import { ConceptGraphPayload, GraphFoldedConcept } from '../types.internal';

/**
 * A fifteen-event series with its events' own graphs, for looking at the whole hybrid (Series sky, Events list,
 * one event's graph, and the links between them) without a backend. Fifteen is the most a series is expected to
 * hold, so this is also the scale check: the Events list, the session legend and filter, and the numbered
 * badges, with the eight-colour palette repeating from event nine.
 *
 * Shape, on purpose:
 * - Twelve Series stars. Craft is in every event; the others in anywhere from three to ten, in different subsets.
 * - Each event graph words a star its own way: sometimes the star's label, sometimes one of the labels it also
 *   encompasses, so cross-links by wording have both kinds to match. Every event also has one concept of its own
 *   that belongs to no star.
 * - Event 8 has no event graph at all (no `artifactId`), and event 12 has an artifact with nothing in it, so the
 *   Events list shows both "No map for this event yet" rows.
 * - Events 2, 5 and 14 have titles (14 a long one); the rest read "Event N". Dates run from June to October.
 *
 * Synthetic text, conversation ids and artifact ids only: nothing names or identifies a participant.
 */
export const HYBRID_EVENT_COUNT = 15;
const CONV = Array.from({ length: HYBRID_EVENT_COUNT }, (_, i) => `6733fe79ca20209f1fa05${String(i).padStart(3, '0')}`);
const ART = CONV.map((_, i) => `6733fe79ca20209f1fa06${String(i).padStart(3, '0')}`);
const NO_GRAPH_EVENT = 7;
const EMPTY_GRAPH_EVENT = 11;
const DATES = [
  '2026-06-02', '2026-06-16', '2026-06-30', '2026-07-14', '2026-07-28', '2026-08-11', '2026-08-25', '2026-09-08',
  '2026-09-15', '2026-09-22', '2026-09-29', '2026-10-06', '2026-10-13', '2026-10-20', '2026-10-27',
]; // prettier-ignore
const TITLES: Record<number, string> = {
  1: 'Memory and the archive',
  4: 'Craft after automation',
  13: 'What a long conversation about apprenticeship, trust and who gets credit for finished work actually settled',
};

const THEMES: { label: string; members: string[] }[] = [
  { label: 'Craft', members: ['Making', 'Handiwork', 'Skill'] },
  { label: 'Authorship', members: ['Ownership', 'Credit'] },
  { label: 'Memory', members: ['Remembering'] },
  { label: 'Invisible labour', members: ['Unseen effort', 'Hidden work'] },
  { label: 'Taste', members: ['Judgement'] },
  { label: 'Care', members: ['Attention'] },
  { label: 'Speed', members: [] },
  { label: 'The archive', members: ['Record keeping'] },
  { label: 'Risk', members: ['Uncertainty', 'Chance'] },
  { label: 'Ritual', members: ['Routine'] },
  { label: 'Trust', members: ['Reliability'] },
  { label: 'Teaching', members: ['Apprenticeship', 'Mentoring'] },
];
const OWN_CONCEPTS = [
  'Tea breaks', 'Whose chair it is', 'The loud room', 'Printed handouts', 'Late arrivals', 'A borrowed tool',
  'The long table', 'Quiet corners', 'Saying thank you', 'Old photographs', 'The back stairs', 'Lunch rota',
  'Spare keys', 'The noticeboard', 'Winter hours',
]; // prettier-ignore

const inEvent = (theme: number, event: number) => theme === 0 || (event + theme) % (3 + (theme % 4)) < 1 + (theme % 3);
/** Which wording event `e` used for theme `t`: the star's own label, or one of the labels it also encompasses. */
const wording = (t: number, e: number): string => {
  const variants = [THEMES[t].label, ...THEMES[t].members];
  return variants[(e + t) % variants.length];
};
const themesIn = (e: number) => THEMES.map((_, t) => t).filter((t) => inEvent(t, e));
const statement = (e: number, a: string, b: string) => `In event ${e + 1}, a remark about how ${a} and ${b} meet.`;
const quoted = (e: number, j: number) => (e + j) % 3 !== 2;

function buildSeries(): ConceptGraphPayload {
  const eventsOf = (t: number) => CONV.map((_, e) => e).filter((e) => inEvent(t, e));
  const contributions: ConceptGraphPayload['contributions'] = [];
  const touching = new Map<number, string[]>();
  for (let e = 0; e < HYBRID_EVENT_COUNT; e++) {
    const list = themesIn(e);
    for (let j = 0; j + 1 < list.length; j++) {
      const id = `h-k${e}-${j}`;
      contributions.push({
        id,
        kind: j % 2 ? 'tempers' : 'bears on',
        concepts: [`h-c-${list[j]}`, `h-c-${list[j + 1]}`],
        ...(quoted(e, j) ? { statement: statement(e, wording(list[j], e), wording(list[j + 1], e)) } : {}),
        provenance: { conversationId: CONV[e] },
      });
      for (const t of [list[j], list[j + 1]]) touching.set(t, [...(touching.get(t) ?? []), id]);
    }
  }
  const foldedConcepts: GraphFoldedConcept[] = [];
  THEMES.forEach((theme, t) => {
    theme.members.forEach((label, m) => {
      const events = eventsOf(t).filter((e) => wording(t, e) === label);
      if (events.length === 0) return;
      foldedConcepts.push({
        id: `hf-${t}-${m}`,
        label,
        foldedInto: `h-c-${t}`,
        ...(m % 2 === 0
          ? { gloss: `What ${label.toLowerCase()} adds to how the group talks about ${theme.label.toLowerCase()}.` }
          : {}),
        conversationIds: events.map((e) => CONV[e]),
        contributions: (touching.get(t) ?? [])
          .filter((id) => events.includes(Number(id.slice(3).split('-')[0])))
          .slice(0, 3),
      });
    });
  });
  return {
    sessions: CONV.map((conversationId, i) => ({
      conversationId,
      order: i + 1,
      date: DATES[i],
      ...(TITLES[i] ? { title: TITLES[i] } : {}),
      ...(i === NO_GRAPH_EVENT ? {} : { artifactId: ART[i] }),
    })),
    originPrompts: [
      {
        id: 'h-p1',
        text: 'What does making something by hand still mean to you?',
        provenance: { conversationId: CONV[0] },
      },
    ],
    concepts: THEMES.map((theme, t) => {
      const events = eventsOf(t);
      return {
        id: `h-c-${t}`,
        label: theme.label,
        provenance: { conversationId: CONV[events[0]] },
        conversationIds: events.map((e) => CONV[e]),
        ...(t % 2 === 0
          ? { gloss: `How ${theme.label.toLowerCase()} came up across the series, and what the group kept returning to.` }
          : {}),
        ...(t === 0 ? { origin: 'h-p1' } : {}),
      };
    }),
    contributions,
    foldedConcepts,
  };
}

function buildEventGraph(e: number): ConceptGraphPayload {
  const list = themesIn(e);
  const ids = list.map((t, j) => ({ id: `ev${e + 1}-c${j}`, label: wording(t, e) }));
  const own = { id: `ev${e + 1}-own`, label: OWN_CONCEPTS[e] };
  const contributions: ConceptGraphPayload['contributions'] = [];
  for (let j = 0; j + 1 < ids.length; j++) {
    contributions.push({
      id: `ev${e + 1}-k${j}`,
      kind: j % 2 ? 'tempers' : 'bears on',
      concepts: [ids[j].id, ids[j + 1].id],
      ...(quoted(e, j) ? { statement: statement(e, ids[j].label, ids[j + 1].label) } : {}),
      provenance: { conversationId: CONV[e] },
    });
  }
  contributions.push({
    id: `ev${e + 1}-own-k`,
    kind: 'raised by',
    concepts: [own.id],
    statement: `In event ${e + 1}, someone raised ${own.label.toLowerCase()} as a thing that shapes the room.`,
    provenance: { conversationId: CONV[e] },
  });
  return {
    originPrompts: [],
    concepts: [...ids, own].map((c) => ({ ...c, provenance: { conversationId: CONV[e] } })),
    contributions,
  };
}

export const hybridSeriesFixture: ConceptGraphPayload = buildSeries();

/** Each event's own graph by artifact id. Event 8 has no artifact, and event 12's is empty. */
export const hybridEventGraphs: Record<string, ConceptGraphPayload> = Object.fromEntries(
  CONV.flatMap((_, e) =>
    e === NO_GRAPH_EVENT
      ? []
      : [[ART[e], e === EMPTY_GRAPH_EVENT ? { concepts: [], contributions: [], originPrompts: [] } : buildEventGraph(e)]],
  ),
);

/** Reads an event graph the way the page does, from the fixture: null when there is nothing to read. */
export const loadHybridEventGraph = async (artifactId: string): Promise<ConceptGraphPayload | null> =>
  hybridEventGraphs[artifactId] ?? null;
