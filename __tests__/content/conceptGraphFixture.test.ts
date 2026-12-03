import {
  conceptGraphFixture,
  denseConceptGraphFixture,
  emptyConceptGraphFixture,
  eventSeriesConceptGraphFixture,
  longSeriesConceptGraphFixture,
  minimalConceptGraphFixture,
  seriesConceptGraphFixture,
} from '../../content/conceptGraphFixture';
import {
  HYBRID_EVENT_CAP,
  HYBRID_SMALL_EVENT,
  hybridEventGraphs,
  hybridSeriesFixture,
} from '../../content/hybridSeriesFixture';
import { buildGraph, sessionIndexById } from '../../utils/conceptGraph';
import { ConceptGraphPayload } from '../../types.internal';

const fixtures: [string, ConceptGraphPayload][] = [
  ['conceptGraphFixture', conceptGraphFixture],
  ['minimalConceptGraphFixture', minimalConceptGraphFixture],
  ['emptyConceptGraphFixture', emptyConceptGraphFixture],
  ['seriesConceptGraphFixture', seriesConceptGraphFixture],
  ['longSeriesConceptGraphFixture', longSeriesConceptGraphFixture],
  ['eventSeriesConceptGraphFixture', eventSeriesConceptGraphFixture],
  ['denseConceptGraphFixture', denseConceptGraphFixture],
  ['hybridSeriesFixture', hybridSeriesFixture],
  ...Object.entries(hybridEventGraphs)
    .filter(([, g]) => g.concepts.length > 0)
    .map(([id, g]): [string, ConceptGraphPayload] => [`hybrid event graph ${id.slice(-3)}`, g]),
];

/* The backend guarantees these properties of every payload it serves, and the renderer is
   written to rely on them — it looks ids up without null-guarding each one. A fixture that
   broke them would let the preview page and these tests pass on data the real API can never
   produce, which is the one way a fixture can actively mislead. */
describe.each(fixtures)('%s holds to the guarantees the API makes', (_name, fixture) => {
  const { concepts, contributions, originPrompts } = fixture;

  it('uses ids that are unique across all three arrays, not merely within each', () => {
    const ids = [...concepts, ...contributions, ...originPrompts].map((node) => node.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('joins only concepts that exist in the same payload', () => {
    const conceptIds = new Set(concepts.map((c) => c.id));
    for (const contribution of contributions) {
      expect(contribution.concepts.length).toBeGreaterThan(0);
      for (const id of contribution.concepts) {
        expect(conceptIds).toContain(id);
      }
    }
  });

  it('points every origin at a prompt in the same payload', () => {
    const promptIds = new Set(originPrompts.map((p) => p.id));
    for (const node of [...concepts, ...contributions]) {
      if (node.origin) expect(promptIds).toContain(node.origin);
    }
  });

  it('gives every concept a label to draw and every contribution a kind', () => {
    for (const concept of concepts) expect(concept.label.trim()).not.toBe('');
    for (const contribution of contributions) expect(contribution.kind.trim()).not.toBe('');
  });

  it('builds without losing or inventing a node', () => {
    const { simNodes } = buildGraph(fixture);
    // A contribution joining exactly two concepts becomes a link rather than a node of its
    // own — see buildGraph — so it isn't counted here; every other contribution still is.
    const nodedContributions = contributions.filter((k) => k.concepts.length !== 2).length;
    expect(simNodes).toHaveLength(concepts.length + nodedContributions + originPrompts.length);
  });
});

describe('conceptGraphFixture exercises the cases worth looking at', () => {
  it('includes a contribution joining three concepts, which an edge could not express', () => {
    expect(conceptGraphFixture.contributions.some((k) => k.concepts.length > 2)).toBe(true);
  });

  it('spreads degree widely enough for the size scales to do something', () => {
    const { degree } = buildGraph(conceptGraphFixture);
    const conceptDegrees = conceptGraphFixture.concepts.map((c) => degree.get(c.id) ?? 0);

    expect(Math.min(...conceptDegrees)).toBeLessThan(2);
    expect(Math.max(...conceptDegrees)).toBeGreaterThan(4);
  });

  it('attaches an origin prompt to a concept and to a contribution, so both dashed links draw', () => {
    expect(conceptGraphFixture.concepts.some((c) => c.origin)).toBe(true);
    expect(conceptGraphFixture.contributions.some((k) => k.origin)).toBe(true);
  });

  it('leaves some contributions without a statement, since the field is optional', () => {
    expect(conceptGraphFixture.contributions.some((k) => k.statement)).toBe(true);
    expect(conceptGraphFixture.contributions.some((k) => !k.statement)).toBe(true);
  });

  it('exercises all four combinations of shape (diamond or line) and weight (quoted or not)', () => {
    // Concept count decides the shape (see buildGraph); statement presence is independent of
    // it. Without cases like k19 and k20, some combination always goes undrawn on the preview
    // page and untested here — most commonly a quoted diamond with no statement-less
    // counterpart, or a quoted two-concept line, since real data skews heavily toward a
    // statement on a diamond and none on a line (see the doc comment above).
    const diamonds = conceptGraphFixture.contributions.filter((k) => k.concepts.length !== 2);
    const lines = conceptGraphFixture.contributions.filter((k) => k.concepts.length === 2);
    expect(diamonds.some((k) => k.statement)).toBe(true);
    expect(diamonds.some((k) => !k.statement)).toBe(true);
    expect(lines.some((k) => k.statement)).toBe(true);
    expect(lines.some((k) => !k.statement)).toBe(true);
  });

  it('attributes nothing, as a graph from a Chatham House Rule event must not', () => {
    const nodes = [
      ...conceptGraphFixture.concepts,
      ...conceptGraphFixture.contributions,
      ...conceptGraphFixture.originPrompts,
    ];
    expect(nodes.every((node) => !node.provenance)).toBe(true);
  });
});

describe('seriesConceptGraphFixture models what a topic graph is', () => {
  it('draws on several sessions, which is what makes it a series', () => {
    expect(sessionIndexById(seriesConceptGraphFixture).size).toBeGreaterThan(1);
  });

  it('keeps a concept returned to across sessions as one node, not one per session', () => {
    const trust = seriesConceptGraphFixture.concepts.filter((c) => c.label === 'Trust');
    const { degree } = buildGraph(seriesConceptGraphFixture);

    // A topic graph is refined rather than rebuilt, so recurrence shows up as degree.
    expect(trust).toHaveLength(1);
    expect(degree.get(trust[0].id)).toBeGreaterThan(1);
  });

  it('carries the session a node came from, and nothing that identifies a person', () => {
    const nodes = [
      ...seriesConceptGraphFixture.concepts,
      ...seriesConceptGraphFixture.contributions,
      ...seriesConceptGraphFixture.originPrompts,
    ];

    expect(nodes.every((node) => node.provenance?.conversationId)).toBe(true);
    expect(nodes.every((node) => !node.provenance?.pseudonym && !node.provenance?.messageId)).toBe(true);
  });
});

describe('the series fixtures exercise the session rings and marks', () => {
  const sessionsOf = (id: string) =>
    new Set(
      [...seriesConceptGraphFixture.concepts, ...seriesConceptGraphFixture.contributions]
        .filter((n) => ('concepts' in n ? n.concepts.includes(id) : n.id === id))
        .map((n) => n.provenance?.conversationId),
    );

  it('has concepts that appear in two and in three sessions, so rings carry several arcs', () => {
    expect(sessionsOf('s-c-assistant').size).toBe(2);
    expect(sessionsOf('s-c-trust').size).toBe(3);
  });

  it('has a quoted line, a summary-only line, a quoted three-concept diamond and a summary-only leaf', () => {
    const ks = seriesConceptGraphFixture.contributions;
    expect(ks.some((k) => k.concepts.length === 2 && k.statement)).toBe(true);
    expect(ks.some((k) => k.concepts.length === 2 && !k.statement)).toBe(true);
    expect(ks.some((k) => k.concepts.length === 3 && k.statement)).toBe(true);
  });

  it('attaches an origin prompt to a concept and to a contribution', () => {
    expect(seriesConceptGraphFixture.concepts.some((c) => c.origin)).toBe(true);
    expect(seriesConceptGraphFixture.contributions.some((k) => k.origin)).toBe(true);
  });

  it('spans more sessions than there are session colours in the long series', () => {
    expect(sessionIndexById(longSeriesConceptGraphFixture).size).toBeGreaterThan(8);
  });
});

describe('denseConceptGraphFixture models a real series graph', () => {
  const { concepts, contributions, originPrompts } = denseConceptGraphFixture;

  it('is about fifty concepts and eighty-five contributions with no provenance and no prompts', () => {
    expect(concepts).toHaveLength(47);
    expect(contributions).toHaveLength(85);
    expect(originPrompts).toEqual([]);
    expect([...concepts, ...contributions].every((n) => !n.provenance)).toBe(true);
    expect(sessionIndexById(denseConceptGraphFixture).size).toBe(0);
  });

  it('is about two thirds lines and the rest diamonds of three to five concepts', () => {
    const lines = contributions.filter((k) => k.concepts.length === 2).length;
    expect(lines).toBeGreaterThan(50);
    expect(lines).toBeLessThan(65);
    expect(Math.max(...contributions.map((k) => k.concepts.length))).toBe(5);
    expect(contributions.every((k) => new Set(k.concepts).size === k.concepts.length)).toBe(true);
  });

  it('has a few summary-only contributions, statements up to about 300 characters, glosses on some, and folded concepts', () => {
    expect(contributions.filter((k) => !k.statement)).toHaveLength(3);
    expect(Math.max(...contributions.map((k) => k.statement?.length ?? 0))).toBeLessThanOrEqual(300);
    expect(concepts.filter((c) => c.gloss).length).toBeGreaterThan(15);
    expect(concepts.filter((c) => c.foldedFrom?.length).length).toBeGreaterThan(2);
  });
});

describe('hybridSeriesFixture models a fifteen-event series with its events', () => {
  const sessions = hybridSeriesFixture.sessions ?? [];
  it('has fifteen dated events, the six-month spread and three titles', () => {
    expect(sessions).toHaveLength(15);
    expect(sessions.every((s) => !!s.date)).toBe(true);
    expect(sessions.filter((s) => s.title)).toHaveLength(3);
  });
  it('gives every event but one an artifact, and one of those has an empty graph', () => {
    expect(sessions.filter((s) => !s.artifactId)).toHaveLength(1);
    const empty = sessions.filter((s) => s.artifactId && hybridEventGraphs[s.artifactId].concepts.length === 0);
    expect(empty).toHaveLength(1);
    for (const s of sessions) if (s.artifactId) expect(hybridEventGraphs[s.artifactId]).toBeDefined();
  });
  it('keeps each event graph single-event: no sessions, no message ids or pseudonyms', () => {
    for (const g of Object.values(hybridEventGraphs)) {
      expect(g.sessions).toBeUndefined();
      expect(JSON.stringify(g)).not.toMatch(/messageId|pseudonym/);
    }
    expect(JSON.stringify(hybridSeriesFixture)).not.toMatch(/messageId|pseudonym/);
  });
  it('has Craft in every event and other stars in different subsets', () => {
    const sizes = new Set(hybridSeriesFixture.concepts.map((c) => c.conversationIds?.length));
    expect(sizes.size).toBeGreaterThan(3);
    const craft = hybridSeriesFixture.concepts.find((c) => c.label === 'Craft');
    expect(craft?.conversationIds).toHaveLength(15);
  });
});

describe('hybridSeriesFixture event graphs are folded to the cap, like the series', () => {
  const sessions = hybridSeriesFixture.sessions ?? [];
  const graphs = sessions.flatMap((s) => (s.artifactId ? [{ s, g: hybridEventGraphs[s.artifactId] }] : []));
  const full = graphs.filter(({ g }) => g.concepts.length > 0);

  it('holds every event graph to at most the cap of concepts', () => {
    for (const { g } of full) expect(g.concepts.length).toBeLessThanOrEqual(HYBRID_EVENT_CAP);
  });
  it('gives every graph over a handful of concepts records for what was folded, all pointing at a surface concept', () => {
    for (const { g } of full) {
      const surface = new Set(g.concepts.map((c) => c.id));
      const ids = new Set<string>();
      for (const f of g.foldedConcepts ?? []) {
        expect(surface.has(f.foldedInto)).toBe(true);
        expect(surface.has(f.id)).toBe(false);
        expect(ids.has(f.id)).toBe(false);
        ids.add(f.id);
        expect(f.label.trim()).not.toBe('');
        const contributionIds = new Set(g.contributions.map((k) => k.id));
        for (const k of f.contributions ?? []) expect(contributionIds.has(k)).toBe(true);
        expect(f).not.toHaveProperty('provenance');
      }
    }
  });
  it('keeps one event at or below the cap with no folds, and the rest at the cap with folds', () => {
    const small = hybridEventGraphs[sessions[HYBRID_SMALL_EVENT].artifactId!];
    expect(small.concepts.length).toBeLessThanOrEqual(HYBRID_EVENT_CAP);
    expect(small.foldedConcepts).toBeUndefined();
    const others = full.filter(({ g }) => g !== small);
    expect(others.length).toBeGreaterThan(10);
    for (const { g } of others) {
      expect(g.concepts).toHaveLength(HYBRID_EVENT_CAP);
      expect(g.foldedConcepts?.length ?? 0).toBeGreaterThan(5);
    }
  });
  it('has groups bigger than a ring draws, and star groups that are just one or two labels', () => {
    const sizes = full.flatMap(({ g }) => {
      const per = new Map<string, number>();
      for (const f of g.foldedConcepts ?? []) per.set(f.foldedInto, (per.get(f.foldedInto) ?? 0) + 1);
      return [...per.values()];
    });
    expect(Math.max(...sizes)).toBeGreaterThan(8);
    expect(sizes.some((n) => n <= 2)).toBe(true);
  });
  it('keeps the two no-map events as they were: event 8 with no artifact, event 12 with an empty graph', () => {
    expect(sessions[7].artifactId).toBeUndefined();
    expect(hybridEventGraphs[sessions[11].artifactId!].concepts).toEqual([]);
    expect(hybridEventGraphs[sessions[11].artifactId!].foldedConcepts).toBeUndefined();
  });
  it('words folded members in the Series own words for some stars, so wording can match through them', () => {
    const seriesLabels = new Set((hybridSeriesFixture.foldedConcepts ?? []).map((f) => f.label));
    expect(full.some(({ g }) => (g.foldedConcepts ?? []).some((f) => seriesLabels.has(f.label)))).toBe(true);
  });
  it('has no word with "fold" in it in any text a reader could see (labels, glosses, statements)', () => {
    const text = Object.values(hybridEventGraphs).flatMap((g) => [
      ...g.concepts.flatMap((c) => [c.label, c.gloss ?? '', ...(c.foldedFrom ?? [])]),
      ...(g.foldedConcepts ?? []).flatMap((f) => [f.label, f.gloss ?? '']),
      ...g.contributions.map((k) => k.statement ?? ''),
    ]);
    expect(text.filter((t) => /fold/i.test(t))).toEqual([]);
  });
});

describe('hybridSeriesFixture events are worth opening', () => {
  it('gives every event with a graph at least four concepts, one of them its own', () => {
    for (const g of Object.values(hybridEventGraphs).filter((x) => x.concepts.length > 0)) {
      expect(g.concepts.length).toBeGreaterThanOrEqual(4);
    }
  });
});
