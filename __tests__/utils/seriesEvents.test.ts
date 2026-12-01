import { hybridEventGraphs, hybridSeriesFixture } from '../../content/hybridSeriesFixture';
import {
  eventsOfStar,
  matchEventConcepts,
  parseSeriesNav,
  seriesEvents,
  seriesNavQuery,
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
    for (const c of graph.concepts) expect(m.has(c.id)).toBe(/^ev1-c\d+$/.test(c.id));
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
    expect(parseSeriesNav({ view: 'nonsense', event: ['x', 'y'] })).toEqual({ view: 'series' });
  });
  it('round-trips through the query', () => {
    for (const nav of [
      { view: 'series' as const },
      { view: 'events' as const },
      { view: 'events' as const, eventId: 'abc' },
      { view: 'events' as const, eventId: 'abc', starId: 's1' },
      { view: 'series' as const, starId: 's1' },
    ]) {
      const q = Object.fromEntries(Object.entries(seriesNavQuery(nav)).filter(([, v]) => v !== undefined));
      expect(parseSeriesNav(q)).toEqual(nav);
    }
  });
});
