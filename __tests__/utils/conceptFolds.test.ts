import { foldedConceptGraphFixture } from '../../content/conceptGraphFixture';
import {
  FOLD_RING_CAP,
  FOLD_RING_RADIUS,
  foldCount,
  foldRing,
  foldedById,
  foldsBySurvivor,
  hashId,
  layoutRingLabels,
  plainFoldedLabels,
  searchConcepts,
  survivorLabelBox,
} from '../../utils/conceptFolds';
import { GraphFoldedConcept } from '../../types.internal';
import { estimateTextWidth } from '../../utils/conceptGraph';
import { polarPoint } from '../../utils/conceptSky';

const payload = foldedConceptGraphFixture;
const folds = foldsBySurvivor(payload);
const rec = (id: string, extra: Partial<GraphFoldedConcept> = {}): GraphFoldedConcept => ({
  id,
  label: id,
  foldedInto: 's-c-trust',
  ...extra,
});

describe('foldsBySurvivor', () => {
  it('groups a payload once and gives every caller the same grouping', () => {
    expect(foldsBySurvivor(payload)).toBe(foldsBySurvivor(payload));
    expect(foldsBySurvivor({ ...payload })).not.toBe(foldsBySurvivor(payload));
  });

  it('groups again when the payload gets different lists, so a stale grouping is never served', () => {
    const own = { concepts: payload.concepts, foldedConcepts: payload.foldedConcepts };
    const before = foldsBySurvivor(own);
    own.foldedConcepts = [...(payload.foldedConcepts ?? []), rec('extra-one')];
    const after = foldsBySurvivor(own);
    expect(after).not.toBe(before);
    expect(after.get('s-c-trust')!.map((f) => f.id)).toContain('extra-one');
    expect(before.get('s-c-trust')!.map((f) => f.id)).not.toContain('extra-one');
  });

  it('groups records by survivor, sorted by label', () => {
    expect(folds.get('s-c-trust')!.map((f) => f.label)).toEqual(['Dependability', 'Reliability']);
    expect(folds.get('s-c-skepticism')).toHaveLength(10);
    expect(folds.has('s-c-habit')).toBe(false);
    expect(foldedById(folds).get('f-reliability')?.foldedInto).toBe('s-c-trust');
  });

  it('is empty for v1-v6 data with no records', () => {
    expect(foldsBySurvivor({ concepts: payload.concepts }).size).toBe(0);
    expect(foldsBySurvivor({}).size).toBe(0);
  });

  it('drops records that point off the surface, repeat an id, or reuse a surface id', () => {
    const out = foldsBySurvivor({
      concepts: payload.concepts,
      foldedConcepts: [
        rec('a'),
        rec('a', { label: 'again' }),
        rec('b', { foldedInto: 'nope' }),
        rec('s-c-habit'),
        rec('c', { foldedInto: 'f-reliability' }),
      ],
    });
    expect([...out.values()].flat().map((f) => f.id)).toEqual(['a']);
  });
});

describe('foldCount and plainFoldedLabels', () => {
  const concept = (id: string) => payload.concepts.find((c) => c.id === id)!;

  it('counts records, falling back to the foldedFrom labels of a v1-v6 graph', () => {
    expect(foldCount(concept('s-c-trust'), folds)).toBe(2);
    expect(foldCount(concept('s-c-habit'), folds)).toBe(1);
    expect(foldCount(concept('s-c-blame'), folds)).toBe(0);
  });

  it('keeps as plain text only the labels no record stands for', () => {
    expect(plainFoldedLabels(concept('s-c-trust'), folds.get('s-c-trust')!)).toEqual([]);
    expect(plainFoldedLabels(concept('s-c-habit'), [])).toEqual(['Routine']);
    expect(plainFoldedLabels({ id: 'x', label: 'X', foldedFrom: ['A', 'b'] }, [rec('r', { label: 'B' })])).toEqual(['A']);
  });
});

describe('searchConcepts', () => {
  it('finds surface and folded labels, case-insensitively, and names the survivor of a folded hit', () => {
    expect(searchConcepts(payload, 'RELIAB')).toEqual([
      {
        key: 'f-reliability',
        label: 'Reliability',
        conceptId: 's-c-trust',
        foldedId: 'f-reliability',
        survivorLabel: 'Trust',
      },
    ]);
    expect(searchConcepts(payload, 'trust')[0]).toEqual({ key: 's-c-trust', label: 'Trust', conceptId: 's-c-trust' });
  });

  it('ranks prefix matches before inner ones, and surface before folded', () => {
    const labels = searchConcepts(payload, 'is').map((h) => h.label);
    expect(labels.indexOf('Distrust')).toBeGreaterThan(labels.indexOf('Disappointment'));
  });

  it('gives nothing for a blank query, and honours the limit', () => {
    expect(searchConcepts(payload, '   ')).toEqual([]);
    expect(searchConcepts(payload, 'e', 3)).toHaveLength(3);
  });

  it('searches labels only: never glosses, statements or ids', () => {
    expect(searchConcepts(payload, 'plan around')).toEqual([]);
    expect(searchConcepts(payload, 'f-reliab')).toEqual([]);
  });
});

describe('foldRing', () => {
  const center = { x: 500, y: 340 };
  const many = Array.from({ length: 12 }, (_, i) => rec(`f-${i}`, { contributions: i < 2 ? ['k1', 'k2'] : [] }));

  it('is deterministic by id hash, whatever order the records arrive in', () => {
    const a = foldRing(center, 's-c-trust', many);
    const b = foldRing(center, 's-c-trust', [...many].reverse());
    expect(b).toEqual(a);
    expect(hashId('s-c-trust')).toBe(hashId('s-c-trust'));
  });

  it('puts every child on the ring, evenly spaced so none overlap', () => {
    const { placed } = foldRing(center, 's-c-trust', many.slice(0, 5));
    expect(placed).toHaveLength(5);
    for (const p of placed)
      expect(Math.hypot(p.position.x - center.x, p.position.y - center.y)).toBeCloseTo(FOLD_RING_RADIUS, 5);
    const gaps = placed.map((p, i) => {
      const q = placed[(i + 1) % placed.length];
      return Math.hypot(p.position.x - q.position.x, p.position.y - q.position.y);
    });
    expect(Math.min(...gaps)).toBeGreaterThan(30);
  });

  it('caps the ring, keeping the records with the most statements, and counts the rest', () => {
    const { placed, overflow } = foldRing(center, 's-c-trust', many);
    expect(placed).toHaveLength(FOLD_RING_CAP);
    expect(overflow).toBe(12 - FOLD_RING_CAP);
    expect(placed.map((p) => p.id)).toEqual(expect.arrayContaining(['f-0', 'f-1']));
  });

  it('handles no children', () => {
    expect(foldRing(center, 's-c-trust', [])).toEqual({ placed: [], overflow: 0 });
  });
});

describe('label sizing', () => {
  it('sizes the survivor label and the ring labels from one per-character width', () => {
    const centre = { x: 500, y: 300 };
    const width = (b: { x0: number; x1: number }) => b.x1 - b.x0;
    expect(width(survivorLabelBox(centre, 8, ['Generative ghosts']))).toBeCloseTo(
      estimateTextWidth('Generative ghosts', 12),
    );
    const bounds = { x0: 0, x1: 1000, y0: -30, y1: 710 };
    const placed = [{ id: 'm0', label: 'Doubt', position: { x: 562, y: 300 } }];
    const [l] = layoutRingLabels(placed, centre, { bounds });
    const alone = layoutRingLabels(placed, centre, { bounds, charWidth: estimateTextWidth('x', 12) });
    expect(l).toEqual(alone[0]);
  });
});

describe('layoutRingLabels', () => {
  const bounds = { x0: 6, x1: 994, y0: -30, y1: 710 };
  // Positions are clamped the way ConceptGraphView clamps them, so a star at the edge keeps its children on stage.
  const place = (centre: { x: number; y: number }, labels: string[], start = 0.3) =>
    Array.from({ length: labels.length }, (_, i) => {
      const at = polarPoint(centre, FOLD_RING_RADIUS, start + (i * Math.PI * 2) / labels.length);
      return {
        id: `m${i}`,
        label: labels[i],
        position: { x: Math.min(976, Math.max(24, at.x)), y: Math.min(666, Math.max(14, at.y)) },
      };
    });
  const boxOf = (
    l: ReturnType<typeof layoutRingLabels>[number],
    p: { x: number; y: number },
    charWidth = estimateTextWidth('x', 12),
  ) => {
    const w = l.text.length * charWidth;
    const x = p.x + l.dx;
    const x0 = l.anchor === 'start' ? x : l.anchor === 'end' ? x - w : x - w / 2;
    return { x0, x1: x0 + w, y0: p.y + l.dy - 10, y1: p.y + l.dy + 3 };
  };
  const overlap = (a: { x0: number; x1: number; y0: number; y1: number }, b: typeof a) =>
    a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

  it('keeps every label inside the stage near the right and left edges, flipping side or cutting to fit', () => {
    for (const centre of [
      { x: 990, y: 300 },
      { x: 14, y: 300 },
      { x: 500, y: 2 },
      { x: 500, y: 690 },
    ]) {
      const placed = place(centre, ['Representation versus authenticity', 'Doubt', 'Second-guessing', 'Verification']);
      const out = layoutRingLabels(placed, centre, { bounds });
      out.forEach((l, i) => {
        const b = boxOf(l, placed[i].position);
        expect(b.x0).toBeGreaterThanOrEqual(bounds.x0 - 0.01);
        expect(b.x1).toBeLessThanOrEqual(bounds.x1 + 0.01);
        expect(b.y0).toBeGreaterThanOrEqual(bounds.y0);
        expect(b.y1).toBeLessThanOrEqual(bounds.y1);
      });
    }
  });

  it('keeps the labels of a four-member ring off one another and off the survivor label', () => {
    for (const start of [0, 0.4, 0.8, 1.2, 2.1]) {
      const centre = { x: 500, y: 340 };
      const placed = place(centre, ['Representation', 'Authenticity', 'Provenance and trust', 'Simulation'], start);
      const survivor = survivorLabelBox(centre, 8, ['Generative ghosts']);
      const out = layoutRingLabels(placed, centre, { bounds, obstacles: [survivor] });
      const boxes = out.map((l, i) => boxOf(l, placed[i].position));
      for (let i = 0; i < boxes.length; i++) {
        expect(overlap(boxes[i], survivor)).toBe(false);
        for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i], boxes[j])).toBe(false);
      }
    }
  });

  it('cuts a long label, offers the whole label for hover and focus, and leaves short ones alone', () => {
    const centre = { x: 500, y: 300 };
    const long = 'A really rather long folded concept label that runs on';
    const placed = place(centre, [long], 0);
    const [cutOne] = layoutRingLabels(placed, centre, { bounds });
    expect(cutOne.truncated).toBe(true);
    expect(cutOne.text.endsWith('…')).toBe(true);
    expect(cutOne.full).toBe(long);
    const [whole] = layoutRingLabels(placed, centre, { bounds, fullFor: 'm0' });
    expect(whole).toMatchObject({ text: long, truncated: false });
    const roomy = layoutRingLabels(place(centre, ['Doubt']), centre, { bounds });
    expect(roomy[0]).toMatchObject({ text: 'Doubt', truncated: false });
  });

  it('cuts to the room that is left when neither side of the child has enough', () => {
    const narrow = { x0: 0, x1: 150, y0: -30, y1: 710 };
    const centre = { x: 75, y: 300 };
    const placed = [{ id: 'm0', label: 'A label far wider than this little stage', position: { x: 137, y: 300 } }];
    const [l] = layoutRingLabels(placed, centre, { bounds: narrow });
    expect(l.truncated).toBe(true);
    expect(boxOf(l, placed[0].position).x0).toBeGreaterThanOrEqual(0);
  });

  it('is stable: the same input gives the same layout, and hovering one child leaves the others alone', () => {
    const centre = { x: 500, y: 340 };
    const placed = place(centre, ['One', 'Two', 'Three', 'Four']);
    const a = layoutRingLabels(placed, centre, { bounds });
    const b = layoutRingLabels(placed, centre, { bounds, fullFor: 'm1' });
    expect(layoutRingLabels(placed, centre, { bounds })).toEqual(a);
    expect(b.filter((l) => l.id !== 'm1')).toEqual(a.filter((l) => l.id !== 'm1'));
  });
});
