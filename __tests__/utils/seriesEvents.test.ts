import { hybridEventGraphs, hybridSeriesFixture } from '../../content/hybridSeriesFixture';
import {
  eventsOfStar,
  findMemberInEvent,
  matchEventConcepts,
  parseSeriesNav,
  seriesEvents,
  seriesNavQuery,
  seriesQueryFor,
  summariseEvent,
} from '../../utils/seriesEvents';
import type { ConceptGraphPayload } from '../../types.internal';

const series: ConceptGraphPayload = {
  sessions: [
    { conversationId: 'b', order: 2, date: '2026-02-01' },
    { conversationId: 'a', order: 1, date: '2026-03-01', title: 'Later but first' },
    { conversationId: 'c', order: 3 },
  ],
  originPrompts: [],
  concepts: [
    { id: 's1', label: 'Trust', foldedFrom: ['Reliability'] },
    { id: 's2', label: 'Craft', gloss: 'What making by hand still means to the people in the room.' },
    { id: 's3', label: 'Care' },
  ],
  contributions: [],
  foldedConcepts: [
    { id: 'f1', label: 'Dependability', foldedInto: 's1' },
    { id: 'f2', label: 'Care', foldedInto: 's3' },
  ],
};
const event = (labels: [string, string?][]): ConceptGraphPayload => ({
  originPrompts: [],
  contributions: [],
  concepts: labels.map(([label, gloss], i) => ({ id: `e${i}`, label, ...(gloss ? { gloss } : {}) })),
});

describe('seriesEvents', () => {
  it('orders by date, with undated events last, and names untitled ones by number', () => {
    expect(seriesEvents(series).map((e) => [e.conversationId, e.label])).toEqual([
      ['b', 'Event 2'],
      ['a', 'Later but first'],
      ['c', 'Event 3'],
    ]);
  });
  it('lists an event once and tolerates no sessions', () => {
    expect(seriesEvents({ sessions: [series.sessions![0], series.sessions![0]] })).toHaveLength(1);
    expect(seriesEvents({})).toEqual([]);
  });
  it('lists fifteen in date order', () => {
    const dates = seriesEvents(hybridSeriesFixture).map((e) => e.date!);
    expect(dates).toHaveLength(15);
    expect([...dates].sort()).toEqual(dates);
  });
});

describe('summariseEvent', () => {
  it('counts concepts and names the most connected few', () => {
    const p: ConceptGraphPayload = {
      originPrompts: [],
      concepts: ['A', 'B', 'C', 'D', 'E'].map((label) => ({ id: label, label })),
      contributions: [
        { id: 'k1', kind: 'x', concepts: ['D', 'E'] },
        { id: 'k2', kind: 'x', concepts: ['D', 'C'] },
      ],
    };
    expect(summariseEvent(p)).toEqual({ conceptCount: 5, line: 'D, C, E and 2 more' });
    expect(summariseEvent(event([['Only']]))).toEqual({ conceptCount: 1, line: 'Only' });
  });
});

describe('matchEventConcepts', () => {
  it('matches by label, by an also-encompassed label and by a long gloss, ignoring case and punctuation', () => {
    const m = matchEventConcepts(
      series,
      event([
        ['trust.'],
        ['Reliability'],
        ['dependability'],
        ['Anything', 'What making by hand still means to the people in the room'],
      ]),
    );
    expect([...m].map(([id, v]) => [id, v.starId, v.basis])).toEqual([
      ['e0', 's1', 'label'],
      ['e1', 's1', 'grouped'],
      ['e2', 's1', 'grouped'],
      ['e3', 's2', 'gloss'],
    ]);
  });
  it('leaves out a concept that fits two stars, and one that fits none', () => {
    // "Care" is a star and also something another star's member goes by.
    const ambiguous = {
      ...series,
      foldedConcepts: [...series.foldedConcepts!, { id: 'f3', label: 'Care', foldedInto: 's1' }],
    };
    expect(matchEventConcepts(ambiguous, event([['Care'], ['Unrelated']])).size).toBe(0);
  });
  it('does not match a short gloss', () => {
    const short = { ...series, concepts: [{ id: 's1', label: 'Trust', gloss: 'Short' }] };
    expect(matchEventConcepts(short, event([['Other', 'Short']])).size).toBe(0);
  });
  it('matches the theme concepts of a fixture event graph to a star, and never an event-only or detail concept', () => {
    const graph = hybridEventGraphs[Object.keys(hybridEventGraphs)[0]];
    const m = matchEventConcepts(hybridSeriesFixture, graph);
    expect(m.size).toBeGreaterThan(3);
    for (const c of graph.concepts) {
      const isTheme = /^ev1-c\d+$/.test(c.id);
      expect(m.has(c.id)).toBe(isTheme);
    }
  });
  describe('with the event graph folded to the cap too', () => {
    const folded = (concepts: [string, string][], members: [string, string, string][]): ConceptGraphPayload => ({
      originPrompts: [],
      contributions: [],
      concepts: concepts.map(([id, label]) => ({ id, label })),
      foldedConcepts: members.map(([id, label, foldedInto]) => ({ id, label, foldedInto })),
    });
    it('matches a survivor by a label folded into it when its own label fits no star', () => {
      const m = matchEventConcepts(series, folded([['e0', 'Steadiness']], [['m0', 'reliability', 'e0']]));
      expect([...m]).toEqual([['e0', { starId: 's1', basis: 'grouped' }]]);
    });
    it('matches by a label the Series star itself carries as a member record', () => {
      const m = matchEventConcepts(series, folded([['e0', 'Steadiness']], [['m0', 'Dependability!', 'e0']]));
      expect(m.get('e0')?.starId).toBe('s1');
    });
    it("lets a survivor's own label win over its members", () => {
      const m = matchEventConcepts(series, folded([['e0', 'Trust']], [['m0', 'Making', 'e0']]));
      expect(m.get('e0')).toEqual({ starId: 's1', basis: 'label' });
    });
    it('says nothing when the members point at two stars, or when its own label already fits two', () => {
      const split = folded(
        [['e0', 'Steadiness']],
        [
          ['m0', 'Reliability', 'e0'],
          ['m1', 'Craft', 'e0'],
        ],
      );
      expect(matchEventConcepts(series, split).size).toBe(0);
      const two = { ...series, foldedConcepts: [...series.foldedConcepts!, { id: 'f3', label: 'Care', foldedInto: 's1' }] };
      expect(matchEventConcepts(two, folded([['e0', 'Care']], [['m0', 'Reliability', 'e0']])).size).toBe(0);
    });
    it('matches a renamed fixture survivor through the labels folded into it', () => {
      const graph = Object.values(hybridEventGraphs).find((g) => g.concepts.some((c) => c.label === 'Making'))!;
      const making = graph.concepts.find((c) => c.label === 'Making')!;
      expect(matchEventConcepts(hybridSeriesFixture, graph).get(making.id)?.basis).toBe('grouped');
      const renamed = {
        ...graph,
        concepts: graph.concepts.map((c) => (c.id === making.id ? { ...c, label: 'Workmanship' } : c)),
      };
      // The survivor is now worded like nothing in the Series, but the labels folded into it still say Craft.
      const m = matchEventConcepts(hybridSeriesFixture, renamed);
      expect(m.get(making.id)).toEqual(expect.objectContaining({ basis: 'grouped' }));
    });
  });
});

describe('findMemberInEvent', () => {
  const ev = (): ConceptGraphPayload => ({
    originPrompts: [],
    contributions: [],
    concepts: [
      { id: 'e0', label: 'Steadiness' },
      { id: 'e1', label: 'Reliability' },
    ],
    foldedConcepts: [{ id: 'm0', label: 'Dependability', foldedInto: 'e0' }],
  });
  it('finds the member among the event concepts first, selecting the star only', () => {
    expect(findMemberInEvent(series, ev(), 'f1')).toEqual({ conceptId: 'e0', foldedId: 'm0' });
    expect(
      findMemberInEvent({ ...series, foldedConcepts: [{ id: 'x', label: 'Reliability', foldedInto: 's1' }] }, ev(), 'x'),
    ).toEqual({ conceptId: 'e1' });
  });
  it('is null when the wording is not there, is in two places, or the member is unknown', () => {
    expect(findMemberInEvent(series, ev(), 'f2')).toBeNull();
    expect(findMemberInEvent(series, ev(), 'nope')).toBeNull();
    const twice = {
      ...ev(),
      concepts: [...ev().concepts, { id: 'e2', label: 'dependability' }, { id: 'e3', label: 'Dependability' }],
    };
    expect(findMemberInEvent(series, twice, 'f1')).toBeNull();
  });
});

describe('eventsOfStar', () => {
  it('names the events a star came up in, in order', () => {
    const craft = hybridSeriesFixture.concepts.find((c) => c.label === 'Craft')!;
    expect(eventsOfStar(hybridSeriesFixture, craft.id)).toHaveLength(15);
    const speed = hybridSeriesFixture.concepts.find((c) => c.label === 'Speed')!;
    expect(eventsOfStar(hybridSeriesFixture, speed.id).length).toBeLessThan(15);
  });
});

describe('deep links', () => {
  it('reads the Series by default, the Events list from view=events, and one event from event=', () => {
    expect(parseSeriesNav({})).toEqual({ view: 'series' });
    expect(parseSeriesNav({ view: 'events' })).toEqual({ view: 'events' });
    expect(parseSeriesNav({ event: 'abc' })).toEqual({ view: 'events', eventId: 'abc' });
    expect(parseSeriesNav({ event: 'abc', star: 's1' })).toEqual({ view: 'events', eventId: 'abc', starId: 's1' });
    expect(parseSeriesNav({ star: 's1' })).toEqual({ view: 'series', starId: 's1' });
    expect(parseSeriesNav({ event: 'abc', star: 's1', member: 'f1' })).toEqual({
      view: 'events',
      eventId: 'abc',
      starId: 's1',
      memberId: 'f1',
    });
    // A member only means something inside an event.
    expect(parseSeriesNav({ member: 'f1' })).toEqual({ view: 'series' });
    expect(parseSeriesNav({ view: 'nonsense', event: ['x', 'y'] })).toEqual({ view: 'series' });
  });
  it('round-trips through the query', () => {
    for (const nav of [
      { view: 'series' as const },
      { view: 'events' as const },
      { view: 'events' as const, eventId: 'abc' },
      { view: 'events' as const, eventId: 'abc', starId: 's1' },
      { view: 'events' as const, eventId: 'abc', starId: 's1', memberId: 'f1' },
      { view: 'series' as const, starId: 's1' },
    ]) {
      const q = Object.fromEntries(Object.entries(seriesNavQuery(nav)).filter(([, v]) => v !== undefined));
      expect(parseSeriesNav(q)).toEqual(nav);
    }
  });
});

describe('seriesQueryFor', () => {
  it('clears a stale member when the next nav has none', () => {
    const query = { topicId: 't', event: 'A', member: 'X', artifactPasscode: 'pw' };
    expect(seriesQueryFor(query, { view: 'events', eventId: 'B' })).toEqual({
      artifactPasscode: 'pw',
      event: 'B',
    });
    expect(seriesQueryFor(query, { view: 'events' })).toEqual({ artifactPasscode: 'pw', view: 'events' });
  });

  it('replaces the member when the next nav names another', () => {
    expect(seriesQueryFor({ event: 'A', member: 'X' }, { view: 'events', eventId: 'A', memberId: 'Y' })).toEqual({
      event: 'A',
      member: 'Y',
    });
  });
});
