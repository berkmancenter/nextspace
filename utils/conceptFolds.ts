import { ConceptGraphPayload, GraphConcept, GraphFoldedConcept } from '../types.internal';
import { estimateTextWidth } from './conceptGraph';
import { Point, polarPoint } from './conceptSky';

/*
 * Folded concepts: members the backend folded into a surface concept to hold the sky at its size cap.
 * Everything here is label, gloss, session and contribution-id data. A folded record has no provenance, and
 * nothing below reads or returns a message id or a pseudonym: these graphs come from Chatham House Rule events.
 */

type FoldPayload = Partial<Pick<ConceptGraphPayload, 'concepts' | 'foldedConcepts'>>;

/** A ring never lays out more than this many children; the rest are counted ("+N in panel"). */
export const FOLD_RING_CAP = 8;
/** Distance from a star to its ring of children, in sky units. */
export const FOLD_RING_RADIUS = 62;

/**
 * Folded records grouped by the surface concept they were folded into, each group sorted by label. A record
 * pointing at a concept that is not on the surface, or repeating an id, is dropped rather than drawn.
 * The result is shared between callers of the same payload, so treat it as read-only.
 */
export function foldsBySurvivor(payload: FoldPayload): Map<string, GraphFoldedConcept[]> {
  // Several callers group the same payload (the scene, search on every keystroke, a deep link's event lookups), so
  // the grouping is kept per payload. It is only reused while the payload still holds the same two lists.
  const cached = groupingCache.get(payload);
  if (cached && cached.concepts === payload.concepts && cached.foldedConcepts === payload.foldedConcepts) {
    return cached.folds;
  }
  const folds = groupFolds(payload);
  groupingCache.set(payload, { concepts: payload.concepts, foldedConcepts: payload.foldedConcepts, folds });
  return folds;
}

const groupingCache = new WeakMap<
  object,
  {
    concepts: FoldPayload['concepts'];
    foldedConcepts: FoldPayload['foldedConcepts'];
    folds: Map<string, GraphFoldedConcept[]>;
  }
>();

function groupFolds(payload: FoldPayload): Map<string, GraphFoldedConcept[]> {
  const surface = new Set((payload.concepts ?? []).map((c) => c.id));
  const seen = new Set<string>();
  const out = new Map<string, GraphFoldedConcept[]>();
  for (const f of payload.foldedConcepts ?? []) {
    if (!f?.id || seen.has(f.id) || surface.has(f.id) || !surface.has(f.foldedInto)) continue;
    seen.add(f.id);
    const list = out.get(f.foldedInto) ?? [];
    list.push(f);
    out.set(f.foldedInto, list);
  }
  for (const list of out.values()) list.sort((a, b) => a.label.localeCompare(b.label));
  return out;
}

/** Folded records by their own id. */
export const foldedById = (folds: Map<string, GraphFoldedConcept[]>): Map<string, GraphFoldedConcept> =>
  new Map([...folds.values()].flat().map((f) => [f.id, f]));

/**
 * How many things a concept also encompasses: its records when it has any, else the labels a v1-v6 graph left
 * in `foldedFrom`. The count behind the satellite marker and the "also encompasses N" label.
 */
export function foldCount(concept: GraphConcept, folds: Map<string, GraphFoldedConcept[]>): number {
  return folds.get(concept.id)?.length ?? concept.foldedFrom?.length ?? 0;
}

/**
 * The labels "Also encompasses" lists as plain text: the `foldedFrom` labels no record stands for. With no
 * records at all that is every label, which is exactly how v1-v6 data reads.
 */
export function plainFoldedLabels(concept: GraphConcept, records: GraphFoldedConcept[]): string[] {
  const covered = new Set(records.map((r) => r.label.trim().toLowerCase()));
  return (concept.foldedFrom ?? []).filter((l) => !covered.has(l.trim().toLowerCase()));
}

export interface SearchHit {
  /** Stable per hit, for list keys and aria ids. */
  key: string;
  label: string;
  /** The surface concept to fly to and select. */
  conceptId: string;
  /** Set when the label is a folded member's: its chip subview opens as well. */
  foldedId?: string;
  /** For a folded hit, the surface concept's label ("folded into Y"). */
  survivorLabel?: string;
}

/**
 * Search over surface and folded labels, case-insensitively. Prefix matches come before inner matches, and
 * surface concepts before folded ones within each, then by label, so the order is stable. Blank gives nothing.
 */
export function searchConcepts(payload: FoldPayload, query: string, limit = 8): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const concepts = payload.concepts ?? [];
  const folds = foldsBySurvivor(payload);
  const byId = new Map(concepts.map((c) => [c.id, c]));
  const candidates: (SearchHit & { rank: number })[] = [];
  const rank = (label: string, folded: boolean) => {
    const at = label.toLowerCase().indexOf(q);
    return at < 0 ? -1 : (at === 0 ? 0 : 2) + (folded ? 1 : 0);
  };
  for (const c of concepts) {
    const r = rank(c.label, false);
    if (r >= 0) candidates.push({ key: c.id, label: c.label, conceptId: c.id, rank: r });
  }
  for (const [survivor, list] of folds) {
    for (const f of list) {
      const r = rank(f.label, true);
      if (r >= 0) {
        candidates.push({
          key: f.id,
          label: f.label,
          conceptId: survivor,
          foldedId: f.id,
          survivorLabel: byId.get(survivor)?.label,
          rank: r,
        });
      }
    }
  }
  return candidates
    .sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label))
    .slice(0, limit)
    .map(({ rank: _rank, ...hit }) => hit);
}

/** 32-bit FNV-1a, so a child's place around its star depends only on ids and is the same on every load. */
export function hashId(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface FoldRing {
  placed: { id: string; label: string; position: Point }[];
  /** Children past the cap, reached from the panel instead. */
  overflow: number;
}

/**
 * Where a star's folded children sit while it is expanded: evenly round a small ring, in id-hash order,
 * starting at an angle taken from the star's own id hash. Even spacing means no two overlap, and hashing means
 * the arrangement never changes between loads or when a sibling is added elsewhere. Past `cap` children the
 * ones with the most statements are kept (ties by id) and the rest are counted in `overflow`.
 */
export function foldRing(
  center: Point,
  survivorId: string,
  records: GraphFoldedConcept[],
  radius = FOLD_RING_RADIUS,
  cap = FOLD_RING_CAP,
): FoldRing {
  const kept = [...records]
    .sort((a, b) => (b.contributions?.length ?? 0) - (a.contributions?.length ?? 0) || a.id.localeCompare(b.id))
    .slice(0, cap)
    .sort((a, b) => hashId(a.id) - hashId(b.id) || a.id.localeCompare(b.id));
  const start = (hashId(survivorId) % 3600) * ((Math.PI * 2) / 3600);
  const step = (Math.PI * 2) / Math.max(kept.length, 1);
  return {
    placed: kept.map((f, i) => ({ id: f.id, label: f.label, position: polarPoint(center, radius, start + i * step) })),
    overflow: Math.max(0, records.length - kept.length),
  };
}

export interface LabelBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface RingLabel {
  id: string;
  /** What to draw: the label, cut with an ellipsis when it would not fit. */
  text: string;
  /** The whole label, for hover, focus and the accessible name. */
  full: string;
  truncated: boolean;
  anchor: 'start' | 'middle' | 'end';
  /** Offset from the child's own position, in sky units. */
  dx: number;
  dy: number;
}

export interface RingLabelOptions {
  /** The stage's drawable area, in sky units. Labels are kept inside it. */
  bounds: LabelBox;
  /** Boxes labels should stay off (the survivor's own label). */
  obstacles?: LabelBox[];
  /** The child whose whole label is being shown (hover or focus); it ignores the other labels. */
  fullFor?: string | null;
  charWidth?: number;
  maxChars?: number;
}

const LABEL_GAP = 10;
const LABEL_ASCENT = 10;
const LABEL_DESCENT = 3;
const MIN_CHARS = 6;
/** The sky draws every label at 12px; one width per character, from the same estimate the rest of the sky uses. */
const LABEL_FONT_SIZE = 12;
const LABEL_CHAR_WIDTH = estimateTextWidth('x', LABEL_FONT_SIZE);

const cut = (s: string, chars: number) => (s.length <= chars ? s : `${s.slice(0, Math.max(chars - 1, 1)).trimEnd()}…`);
const overlaps = (a: LabelBox, b: LabelBox) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** Box of the survivor's own (centred, possibly multi-line) label, so ring labels can keep off it. */
export function survivorLabelBox(centre: Point, radius: number, lines: string[], charWidth = LABEL_CHAR_WIDTH): LabelBox {
  const w = Math.max(0, ...lines.map((l) => l.length)) * charWidth;
  return {
    x0: centre.x - w / 2,
    x1: centre.x + w / 2,
    y0: centre.y + radius + 4,
    y1: centre.y + radius + 16 + (Math.max(lines.length, 1) - 1) * 15 + LABEL_DESCENT,
  };
}

/**
 * Where each ring child's label goes. A label sits on the outside of the ring; near the stage edge it flips to
 * the other side, and when neither side has room it is cut to fit (the whole label is still available on hover
 * or focus via `fullFor`). Labels that would land on another label, a child, or an obstacle are nudged up or
 * down in steps until they clear. Pure, so it is tested without a canvas.
 */
export function layoutRingLabels(
  placed: FoldRing['placed'],
  centre: Point,
  { bounds, obstacles = [], fullFor = null, charWidth = LABEL_CHAR_WIDTH, maxChars = 26 }: RingLabelOptions,
): RingLabel[] {
  const taken: LabelBox[] = [
    ...obstacles,
    ...placed.map((c) => ({ x0: c.position.x - 6, x1: c.position.x + 6, y0: c.position.y - 6, y1: c.position.y + 6 })),
  ];
  const result = new Map<string, RingLabel>();

  const place = (child: FoldRing['placed'][number], full: boolean, avoid: LabelBox[]): RingLabel => {
    const { x: px, y: py } = child.position;
    const ddx = px - centre.x;
    const ddy = py - centre.y;
    let anchor: RingLabel['anchor'] = Math.abs(ddx) < 8 ? 'middle' : ddx > 0 ? 'start' : 'end';
    const limit = full ? Infinity : maxChars;
    const room = (a: RingLabel['anchor']) =>
      a === 'start'
        ? bounds.x1 - (px + LABEL_GAP)
        : a === 'end'
          ? px - LABEL_GAP - bounds.x0
          : 2 * Math.min(px - bounds.x0, bounds.x1 - px);
    const fits = (a: RingLabel['anchor'], n: number) => n * charWidth <= room(a);
    const want = Math.min(child.label.length, limit);
    if (!fits(anchor, want) && anchor !== 'middle') {
      const other = anchor === 'start' ? 'end' : 'start';
      if (fits(other, want) || room(other) > room(anchor)) anchor = other;
    }
    let chars = want;
    if (!fits(anchor, chars)) chars = Math.max(MIN_CHARS, Math.floor(room(anchor) / charWidth));
    const text = chars >= child.label.length ? child.label : cut(child.label, chars);
    const w = text.length * charWidth;
    const dx = anchor === 'middle' ? 0 : anchor === 'start' ? LABEL_GAP : -LABEL_GAP;
    const baseDy = anchor === 'middle' ? (ddy > 0 ? 18 : -12) : 4;
    const boxAt = (dy: number): LabelBox => {
      const x = px + dx;
      const x0 = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2;
      return { x0, x1: x0 + w, y0: py + dy - LABEL_ASCENT, y1: py + dy + LABEL_DESCENT };
    };
    const inside = (b: LabelBox) => b.y0 >= bounds.y0 && b.y1 <= bounds.y1;
    const candidates = [0, 13, -13, 26, -26, 39, -39].map((n) => baseDy + n);
    const dy =
      candidates.find((c) => {
        const b = boxAt(c);
        // Judged on the box without the child's own dot, which the label sits beside by design.
        return inside(b) && !avoid.some((o) => overlaps(b, o));
      }) ??
      candidates.find((c) => inside(boxAt(c))) ??
      baseDy;
    return { id: child.id, text, full: child.label, truncated: text !== child.label, anchor, dx, dy };
  };

  const dots = (id: string) => taken.filter((_, i) => i < obstacles.length || placed[i - obstacles.length]?.id !== id);
  for (const child of placed) {
    if (child.id === fullFor) continue;
    const label = place(child, false, dots(child.id));
    result.set(child.id, label);
    const w = label.text.length * charWidth;
    const x = child.position.x + label.dx;
    const x0 = label.anchor === 'start' ? x : label.anchor === 'end' ? x - w : x - w / 2;
    taken.push({
      x0,
      x1: x0 + w,
      y0: child.position.y + label.dy - LABEL_ASCENT,
      y1: child.position.y + label.dy + LABEL_DESCENT,
    });
  }
  const chosen = placed.find((c) => c.id === fullFor);
  if (chosen) result.set(chosen.id, place(chosen, true, []));
  return placed.map((c) => result.get(c.id)!);
}
