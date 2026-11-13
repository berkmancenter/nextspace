import { foldedConceptGraphFixture } from '../../content/conceptGraphFixture';
import {
  FOLD_RING_CAP,
  FOLD_RING_RADIUS,
  foldCount,
  foldRing,
  foldedById,
  foldsBySurvivor,
  hashId,
  plainFoldedLabels,
  searchConcepts,
} from '../../utils/conceptFolds';
import { GraphFoldedConcept } from '../../types.internal';

const payload = foldedConceptGraphFixture;
const folds = foldsBySurvivor(payload);
const rec = (id: string, extra: Partial<GraphFoldedConcept> = {}): GraphFoldedConcept => ({
  id,
  label: id,
  foldedInto: 's-c-trust',
  ...extra,
});

describe('foldsBySurvivor', () => {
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
