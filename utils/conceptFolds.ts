import { ConceptGraphPayload, GraphConcept, GraphFoldedConcept } from '../types.internal';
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
 */
export function foldsBySurvivor(payload: FoldPayload): Map<string, GraphFoldedConcept[]> {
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
