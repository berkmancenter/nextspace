import { ConceptGraphPayload } from '../types.internal';

/**
 * A stand-in concept graph, for looking at the renderer without a backend.
 *
 * Used by the preview page at `/artifacts/preview` and by the graph's tests, so what the
 * tests assert and what a reviewer eyeballs are the same data. Concepts are the graph's
 * themes; most contributions are leaves — one person's statement about living with an
 * assistant day to day, linked to the single concept it speaks to — and a handful are plain
 * relationships between two concepts that no one statement carries alone. It is shaped to
 * exercise the cases that are easy to get wrong rather than to be a tidy example:
 *
 * - `k18` joins three concepts at once, which is the whole reason contributions are nodes
 *   rather than edges.
 * - Degree varies widely, so the sqrt size scales have something to do.
 * - Two origin prompts are attached, one to a concept and one to a contribution, so the
 *   dashed attribution links are visible and their exclusion from degree is observable.
 * - `c-assistant` is joined by a contribution from nearly every other concept while
 *   `c-hallucination` and `c-workplace-norms` sit at the edge of the graph, so both a hub
 *   and a leaf are on screen.
 * - Some carry no statement at all, since the field is optional, and that is independent of
 *   shape: `k19` is a statement-less leaf (a diamond, since it names one concept) and `k20` is a
 *   two-concept line *with* a statement, the reverse of the usual pairing. All four
 *   combinations of shape (diamond or line) and weight (solid outline for a quote, dashed for
 *   summary only) are on the sky because of these two. Weight is never a different colour:
 *   every one of these, statement or not, is still a specific thing a participant said.
 *
 * Everything here is invented. Statements are written the way the generator's are — the
 * events these graphs come from are held under the Chatham House Rule, so nothing names or
 * identifies a participant, and no fixture should model otherwise.
 */
export const conceptGraphFixture: ConceptGraphPayload = {
  originPrompts: [
    { id: 'p1', text: 'What does it feel like when the assistant actually gets it right?' },
    { id: 'p2', text: 'Where does that feeling break down?' },
  ],
  concepts: [
    { id: 'c-assistant', label: 'The Assistant' },
    { id: 'c-trust', label: 'Trust', origin: 'p1' },
    { id: 'c-skepticism', label: 'Skepticism' },
    { id: 'c-personalization', label: 'Personalization' },
    { id: 'c-habit', label: 'Habit' },
    { id: 'c-boundary-setting', label: 'Boundary-Setting' },
    { id: 'c-attachment', label: 'Emotional Attachment' },
    { id: 'c-hallucination', label: 'Hallucination' },
    { id: 'c-burnout', label: 'Novelty Fatigue' },
    { id: 'c-workplace-norms', label: 'Workplace Norms' },
  ],
  contributions: [
    // Plain relationships between two concepts — no one statement carries these alone, so
    // there is nothing to draw but the relation itself.
    { id: 'k1', kind: 'tempers', concepts: ['c-skepticism', 'c-trust'] },
    { id: 'k2', kind: 'shaped by', concepts: ['c-trust', 'c-workplace-norms'] },
    { id: 'k3', kind: 'accelerates', concepts: ['c-personalization', 'c-burnout'] },
    { id: 'k4', kind: 'dulls', concepts: ['c-habit', 'c-boundary-setting'] },
    { id: 'k5', kind: 'complicates', concepts: ['c-attachment', 'c-boundary-setting'] },
    { id: 'k6', kind: 'meets', concepts: ['c-assistant', 'c-skepticism'] },

    // Leaves: one statement each, linked to the concept it speaks to.
    {
      id: 'k7',
      kind: 'put it this way',
      concepts: ['c-assistant'],
      statement: "Honestly, it's become the first place I go before I even think about opening a search engine.",
    },
    {
      id: 'k8',
      kind: 'admitted',
      concepts: ['c-assistant'],
      statement: 'I catch myself saying thank you to it, then feeling a little silly about that.',
    },
    {
      id: 'k9',
      kind: 'worried',
      concepts: ['c-assistant'],
      statement: "I wonder sometimes if I'm getting worse at writing because it's always right there to lean on.",
    },
    {
      id: 'k10',
      kind: 'admitted',
      concepts: ['c-trust'],
      statement: "I trust it with a first draft, never with anything I'd be embarrassed to have wrong.",
    },
    {
      id: 'k11',
      kind: 'said flatly',
      concepts: ['c-skepticism'],
      statement: "I still read everything it gives me the way I'd read a first-year intern's homework.",
    },
    {
      id: 'k12',
      kind: 'noted',
      concepts: ['c-personalization'],
      statement: 'It only started feeling useful once it remembered how I like things explained.',
    },
    {
      id: 'k13',
      kind: 'confessed',
      concepts: ['c-habit'],
      statement: "I open it before I've even finished forming the question, which worries me a little.",
    },
    {
      id: 'k14',
      kind: 'insisted',
      concepts: ['c-boundary-setting'],
      statement: 'There are things I have decided I will never ask it, on principle.',
    },
    {
      id: 'k15',
      kind: 'admitted, laughing',
      concepts: ['c-attachment'],
      statement: "I know it isn't a person, and I still felt bad cutting the conversation short.",
    },
    {
      id: 'k16',
      kind: 'warned',
      concepts: ['c-hallucination'],
      statement: "It told me something completely wrong with so much confidence that I almost didn't check.",
      origin: 'p2',
    },
    {
      id: 'k17',
      kind: 'sighed',
      concepts: ['c-burnout'],
      statement: "Every few months it changes enough that I feel like I'm learning it all over again.",
    },

    // The one statement that touches three concepts at once — the case a plain edge cannot
    // express, and the reason contributions are nodes rather than links between concepts.
    {
      id: 'k18',
      kind: 'co-shapes',
      concepts: ['c-assistant', 'c-trust', 'c-skepticism'],
      statement:
        "The trust I've built up doesn't come from believing it's always right — it comes from getting fast enough at spotting when it's wrong.",
      origin: 'p1',
    },

    // A leaf without a statement: no one account carried a quotable sentence for it, the
    // same reason a two-concept link can lack one, but this one still gets its own diamond
    // since it names only one concept. Drawn with a dashed outline rather
    // than a different colour — still a participant contribution, just without the quote.
    { id: 'k19', kind: 'referenced', concepts: ['c-workplace-norms'] },

    // The reverse case: a two-concept relationship that DOES carry a statement, drawn as a
    // solid-outlined line rather than a diamond. Rarer in practice than a statement-less line
    // (see the doc comment above), but the legend still has to have something to point at.
    // c-personalization and c-habit, not c-hallucination: that concept's degree of 1 is what
    // keeps the min-degree assertion below meaningful, and this must not raise it.
    {
      id: 'k20',
      kind: 'deepens',
      concepts: ['c-personalization', 'c-habit'],
      statement:
        'Once it started tailoring answers to how I like things explained, checking in with it stopped feeling like a decision and just became part of the routine.',
    },
  ],
};

/**
 * A graph with nothing in it yet. Valid: all three arrays default to empty, so an artifact
 * can be created when an event starts and fill in as it runs. Here so the empty state is as
 * easy to look at as the full one.
 */
export const emptyConceptGraphFixture: ConceptGraphPayload = {
  concepts: [],
  contributions: [],
  originPrompts: [],
};

/**
 * The smallest graph that still draws all three node kinds — one concept, the one leaf
 * statement linked to it, and the prompt that drew the statement out — for checking labels
 * and spacing without eighteen contributions in the way.
 *
 * Its ids are prefixed so they do not collide with the full fixture's. The API only promises
 * ids are unique within one payload, but the preview page puts both graphs on one screen, and
 * two nodes answering to the same id there is confusing to anyone reading the DOM.
 */
export const minimalConceptGraphFixture: ConceptGraphPayload = {
  originPrompts: [{ id: 'min-p1', text: 'What does it feel like when it actually helps?' }],
  concepts: [{ id: 'min-c-assistant', label: 'The Assistant', origin: 'min-p1' }],
  contributions: [
    {
      id: 'min-k1',
      kind: 'admitted',
      concepts: ['min-c-assistant'],
      statement: 'It got the tone exactly right on the first try, and that alone made me trust it a little more.',
    },
  ],
};

/* Three invented conversation ids, standing in for three events in one series. They are
   opaque to the reader — the graph numbers sessions by first appearance rather than showing
   these — and a session is not a person, so unlike the rest of provenance this is safe to
   render. */
const SESSION_ONE = '6733fe79ca20209f1fa02168';
const SESSION_TWO = '6733fe79ca20209f1fa02169';
const SESSION_THREE = '6733fe79ca20209f1fa0216a';

/**
 * A series graph: one topic's worth of sessions folded into a single graph.
 *
 * A topic graph is refined rather than rebuilt, so a concept raised in the first session and
 * returned to in the third is one node with a high degree rather than three nodes — which is
 * what makes `provenance.conversationId` worth rendering here and pointless on a single
 * event's graph. `c-trust` below is exactly that case: raised early, joined again in every
 * session after.
 *
 * Carries `conversationId` and nothing else: a generated graph is unattributed, so a fixture
 * that modelled a pseudonym or a messageId would be modelling data the generator never emits.
 */
export const seriesConceptGraphFixture: ConceptGraphPayload = {
  originPrompts: [
    {
      id: 's-p1',
      text: 'What has to feel trustworthy for this to become part of your day?',
      provenance: { conversationId: SESSION_ONE },
    },
    { id: 's-p2', text: 'Who carries the weight when it lets you down?', provenance: { conversationId: SESSION_THREE } },
  ],
  concepts: [
    { id: 's-c-assistant', label: 'The Assistant', origin: 's-p1', provenance: { conversationId: SESSION_ONE } },
    // A series long enough to outgrow its size cap folds a less-connected concept into a
    // related one rather than dropping it — `foldedFrom` is what survives that fold, and this
    // is the one fixture case exercising it. See NodeDetail's "Also encompasses" line.
    { id: 's-c-trust', label: 'Trust', provenance: { conversationId: SESSION_ONE }, foldedFrom: ['Reliability'] },
    { id: 's-c-skepticism', label: 'Skepticism', provenance: { conversationId: SESSION_TWO } },
    { id: 's-c-habit', label: 'Habit', provenance: { conversationId: SESSION_TWO } },
    { id: 's-c-disappointment', label: 'Disappointment', origin: 's-p2', provenance: { conversationId: SESSION_THREE } },
    { id: 's-c-blame', label: 'Blame', provenance: { conversationId: SESSION_THREE } },
  ],
  contributions: [
    {
      id: 's-k1',
      kind: 'admitted',
      concepts: ['s-c-assistant'],
      statement: 'By the end of the first week I was checking it before I checked anything else.',
      provenance: { conversationId: SESSION_ONE },
    },
    {
      id: 's-k2',
      kind: 'requires',
      concepts: ['s-c-assistant', 's-c-trust'],
      statement: "The first session held that relying on it without trust isn't reliance, it's just risk.",
      provenance: { conversationId: SESSION_ONE },
    },
    {
      id: 's-k3',
      kind: 'wears against',
      concepts: ['s-c-skepticism', 's-c-habit'],
      provenance: { conversationId: SESSION_TWO },
    },
    {
      id: 's-k4',
      kind: 'meets',
      concepts: ['s-c-assistant', 's-c-skepticism'],
      provenance: { conversationId: SESSION_TWO },
    },
    {
      id: 's-k5',
      kind: 'complicates',
      concepts: ['s-c-trust'],
      statement: 'The second session returned to trust, wondering whether skepticism can tell earned trust from mere habit.',
      provenance: { conversationId: SESSION_TWO },
    },
    {
      id: 's-k6',
      kind: 'falls to',
      concepts: ['s-c-disappointment', 's-c-blame'],
      statement:
        'By the third session the question had moved from whether it disappoints to who is left carrying that disappointment.',
      origin: 's-p2',
      provenance: { conversationId: SESSION_THREE },
    },
    {
      id: 's-k7',
      kind: 'depends on',
      concepts: ['s-c-disappointment', 's-c-trust'],
      provenance: { conversationId: SESSION_THREE },
    },
    // Three concepts at once, with a quote: a solid diamond on the series sky. It also gives
    // the assistant and trust a second and third session to draw as ring arcs.
    {
      id: 's-k8',
      kind: 'reshapes',
      concepts: ['s-c-assistant', 's-c-trust', 's-c-habit'],
      statement: 'Once checking it became a habit, how much we trusted it stopped being a choice we made each time.',
      provenance: { conversationId: SESSION_TWO },
    },
  ],
};

/**
 * A series graph after a hard concept cap: the same six stars as the series fixture, but the folded detail is
 * kept as `foldedConcepts` records, so the reader can open it.
 *
 * - Trust encompasses two records (with a gloss, sessions and statements), so its chips are buttons.
 * - Skepticism encompasses ten, more than the in-place ring draws, so "Show inside" lays out eight and counts
 *   the other two in the panel. One of them carries no statements, and one was folded by the fallback.
 * - Habit encompasses a label only, as a v1-v6 graph would: it stays plain text.
 * Search for "reliab" or "dependab" to land on a folded label. Nothing names or identifies a participant.
 */
const FOLD_SKEPTIC_LABELS = [
  'Doubt',
  'Second-guessing',
  'Verification',
  'Distrust',
  'Cynicism',
  'Hedging',
  'Suspicion',
  'Caution',
  'Scrutiny',
  'Wariness',
];
export const foldedConceptGraphFixture: ConceptGraphPayload = {
  ...seriesConceptGraphFixture,
  concepts: seriesConceptGraphFixture.concepts.map((c) => {
    if (c.id === 's-c-trust') return { ...c, foldedFrom: ['Reliability', 'Dependability'] };
    if (c.id === 's-c-skepticism') return { ...c, foldedFrom: FOLD_SKEPTIC_LABELS };
    if (c.id === 's-c-habit') return { ...c, foldedFrom: ['Routine'] };
    return c;
  }),
  foldedConcepts: [
    {
      id: 'f-reliability',
      label: 'Reliability',
      foldedInto: 's-c-trust',
      gloss: 'Whether it does the same thing, the same way, every time you reach for it.',
      conversationIds: [SESSION_ONE, SESSION_TWO],
      contributions: ['s-k2', 's-k5'],
    },
    {
      id: 'f-dependability',
      label: 'Dependability',
      foldedInto: 's-c-trust',
      gloss: 'Being the kind of thing you can plan around.',
      conversationIds: [SESSION_THREE],
      contributions: ['s-k7'],
      forced: true,
    },
    ...FOLD_SKEPTIC_LABELS.map((label, i) => ({
      id: `f-${label.toLowerCase().replace(/[^a-z]+/g, '-')}`,
      label,
      foldedInto: 's-c-skepticism',
      gloss: i === 0 ? 'Not being sure it is right, and saying so.' : undefined,
      conversationIds: [i % 2 === 0 ? SESSION_TWO : SESSION_THREE],
      // Skepticism's own contributions are s-k3, s-k4 and s-k8: spread them, and leave one with none.
      contributions: i === 9 ? [] : [['s-k3', 's-k4', 's-k8'][i % 3]],
    })),
  ],
};

/**
 * A six-event series with a spread of optics: the ten stars span different subsets of the events (one in all six,
 * one in a single event, most in two to four), so every session state can be seen with many events at once:
 * rings cut into up to six arcs, session badges on folded members, the filter, the legend and the List markers.
 * Events 1-3 fall in September and 4-6 in October, each with a date; events 2 and 5 also have titles.
 * Synthetic text, session ids only: nothing names or identifies a participant.
 */
const EVENT_SESSIONS = Array.from({ length: 6 }, (_, i) => `6733fe79ca20209f1fa04${String(i).padStart(3, '0')}`);
const EVENT_DATES = ['2026-09-08', '2026-09-22', '2026-09-29', '2026-10-06', '2026-10-20', '2026-10-27'];
const EVENT_TITLES: Record<number, string> = { 1: 'Memory and the archive', 4: 'Craft after automation' };
const EVENT_CONCEPTS: { id: string; label: string; events: number[] }[] = [
  { id: 'e-c-craft', label: 'Craft', events: [0, 1, 2, 3, 4, 5] },
  { id: 'e-c-authorship', label: 'Authorship', events: [0, 2, 3] },
  { id: 'e-c-memory', label: 'Memory', events: [1, 4] },
  { id: 'e-c-labour', label: 'Invisible labour', events: [2, 3, 5] },
  { id: 'e-c-taste', label: 'Taste', events: [0, 1, 4, 5] },
  { id: 'e-c-care', label: 'Care', events: [3, 4] },
  { id: 'e-c-speed', label: 'Speed', events: [0] },
  { id: 'e-c-archive', label: 'The archive', events: [1, 2, 4] },
  { id: 'e-c-risk', label: 'Risk', events: [5] },
  { id: 'e-c-ritual', label: 'Ritual', events: [0, 3] },
];
const EVENT_LINKS: [string, string, string, number, boolean][] = [
  ['e-k1', 'e-c-craft', 'e-c-authorship', 0, true],
  ['e-k2', 'e-c-craft', 'e-c-taste', 1, true],
  ['e-k3', 'e-c-memory', 'e-c-archive', 1, false],
  ['e-k4', 'e-c-authorship', 'e-c-labour', 2, true],
  ['e-k5', 'e-c-craft', 'e-c-labour', 3, true],
  ['e-k6', 'e-c-care', 'e-c-ritual', 3, false],
  ['e-k7', 'e-c-memory', 'e-c-taste', 4, true],
  ['e-k8', 'e-c-care', 'e-c-craft', 4, true],
  ['e-k9', 'e-c-taste', 'e-c-risk', 5, true],
  ['e-k10', 'e-c-labour', 'e-c-craft', 5, false],
  ['e-k11', 'e-c-speed', 'e-c-ritual', 0, true],
  ['e-k12', 'e-c-archive', 'e-c-authorship', 2, true],
  ['e-k13', 'e-c-craft', 'e-c-archive', 2, true],
];
export const eventSeriesConceptGraphFixture: ConceptGraphPayload = {
  sessions: EVENT_SESSIONS.map((conversationId, i) => ({
    conversationId,
    order: i + 1,
    date: EVENT_DATES[i],
    ...(EVENT_TITLES[i] ? { title: EVENT_TITLES[i] } : {}),
  })),
  originPrompts: [
    {
      id: 'e-p1',
      text: 'What does making something by hand still mean to you?',
      provenance: { conversationId: EVENT_SESSIONS[0] },
    },
    { id: 'e-p2', text: 'What would you want kept, and what let go?', provenance: { conversationId: EVENT_SESSIONS[4] } },
  ],
  concepts: EVENT_CONCEPTS.map((c) => ({
    id: c.id,
    label: c.label,
    provenance: { conversationId: EVENT_SESSIONS[c.events[0]] },
    ...(c.id === 'e-c-craft' ? { origin: 'e-p1', foldedFrom: ['Making', 'Handiwork', 'Skill'] } : {}),
    ...(c.id === 'e-c-memory' ? { origin: 'e-p2' } : {}),
    ...(c.id === 'e-c-labour' ? { foldedFrom: ['Unseen effort'] } : {}),
  })),
  contributions: EVENT_LINKS.map(([id, a, b, event, quoted]) => ({
    id,
    kind: 'bears on',
    concepts: [a, b],
    ...(quoted ? { statement: `A remark from event ${event + 1} about how ${a.slice(4)} and ${b.slice(4)} meet.` } : {}),
    provenance: { conversationId: EVENT_SESSIONS[event] },
  })),
  foldedConcepts: [
    {
      id: 'ef-making',
      label: 'Making',
      foldedInto: 'e-c-craft',
      gloss: 'The act itself, before anyone judges what came of it.',
      conversationIds: EVENT_SESSIONS.slice(0, 6),
      contributions: ['e-k1', 'e-k2', 'e-k5'],
    },
    {
      id: 'ef-handiwork',
      label: 'Handiwork',
      foldedInto: 'e-c-craft',
      gloss: 'What shows the hand that made it.',
      conversationIds: [EVENT_SESSIONS[1], EVENT_SESSIONS[4]],
      contributions: ['e-k8'],
    },
    {
      id: 'ef-skill',
      label: 'Skill',
      foldedInto: 'e-c-craft',
      conversationIds: [EVENT_SESSIONS[0], EVENT_SESSIONS[2], EVENT_SESSIONS[3], EVENT_SESSIONS[5]],
      contributions: ['e-k10'],
    },
    {
      id: 'ef-unseen',
      label: 'Unseen effort',
      foldedInto: 'e-c-labour',
      gloss: 'Work that only shows when it is missing.',
      conversationIds: [EVENT_SESSIONS[2]],
      contributions: ['e-k4'],
    },
  ],
};

/* A small seeded generator, so the fixtures below are the same on every run and in every test. */
function seeded(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A series that spans nine sessions, one more than the eight session colours, so the colour
 * for session nine wraps back to the first. Concepts recur across sessions, so the rings carry
 * several arcs. Small on purpose: it is here to look at the session key and the wrap.
 */
const LONG_SESSIONS = Array.from({ length: 9 }, (_, i) => `6733fe79ca20209f1fa03${String(i).padStart(3, '0')}`);
export const longSeriesConceptGraphFixture: ConceptGraphPayload = {
  // Dates across three months, so the filter groups its sessions by month once there are more than six.
  sessions: LONG_SESSIONS.map((conversationId, i) => ({
    conversationId,
    order: i + 1,
    date: `2026-${String(8 + Math.floor(i / 3)).padStart(2, '0')}-${String(5 + (i % 3) * 8).padStart(2, '0')}`,
  })),
  originPrompts: [
    { id: 'l-p1', text: 'What did the first session leave unsettled?', provenance: { conversationId: LONG_SESSIONS[0] } },
  ],
  concepts: LONG_SESSIONS.map((session, i) => ({
    id: `l-c${i}`,
    label: `Theme ${i + 1}`,
    provenance: { conversationId: session },
    ...(i === 0 ? { origin: 'l-p1' } : {}),
  })),
  contributions: LONG_SESSIONS.map((session, i) => ({
    id: `l-k${i}`,
    kind: 'returns to',
    concepts: [`l-c${i}`, `l-c${(i + 1) % LONG_SESSIONS.length}`],
    ...(i % 3 === 0 ? {} : { statement: `A remark from session ${i + 1} that picks the thread back up.` }),
    provenance: { conversationId: session },
  })),
};

/**
 * A graph the size and shape of a real series graph: forty-seven concepts with long labels,
 * eighty-five contributions (about two thirds joining two concepts, the rest diamonds joining
 * three to five), no provenance at all (so no session rings, filter or prompts), a handful of
 * folded concepts, a gloss on about half the concepts, and three contributions with no
 * statement. Everything is synthetic, generated from a fixed seed, and the statements run up
 * to about three hundred characters, which is what the reading panel has to hold.
 */
export const denseConceptGraphFixture: ConceptGraphPayload = (() => {
  const rand = seeded(20241);
  const pick = <T>(items: T[]) => items[Math.floor(rand() * items.length)];

  const handWritten = [
    'Ambiguity of machine agency and responsibility',
    'Inherited assumptions in training material',
    'Closed systems and who may inspect them',
    'Everyday reliance on automated advice',
    'Slow erosion of professional judgement',
    'Shared vocabulary for describing mistakes',
  ];
  const heads = [
    'Oversight',
    'Consent',
    'Dependence',
    'Transparency',
    'Fatigue',
    'Authority',
    'Care',
    'Bias',
    'Autonomy',
    'Trust',
  ];
  const tails = [
    'in public institutions',
    'around household habits',
    'in workplace routines',
    'of expert judgement',
    'in shared decisions',
    'across cultural settings',
    'in private spaces',
    'during civic debate',
  ];
  const generated = heads.flatMap((h) => tails.map((t) => `${h} ${t}`));
  // Fisher-Yates with the seeded generator, then the first 41 to sit beside the hand-written six.
  for (let i = generated.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [generated[i], generated[j]] = [generated[j], generated[i]];
  }
  const labels = [...handWritten, ...generated.slice(0, 41)];

  const glosses = [
    'How people describe where a decision really came from when a tool shaped it.',
    'A habit that forms quietly and is noticed only when it is interrupted. Several people recognised it in themselves.',
    'The gap between what a system is said to do and what anyone in the room could check.',
  ];
  const concepts = labels.map((label, i) => ({
    id: `d-c${i}`,
    label,
    ...(i % 2 === 0 ? { gloss: glosses[i % glosses.length] } : {}),
    ...(i % 9 === 4 ? { foldedFrom: [`${label.split(' ')[0]} (earlier wording)`] } : {}),
  }));

  const kinds = [
    'enables',
    'tension with',
    'central worry about',
    'depends on',
    'complicates',
    'distinguishes',
    'borrows from',
    'is hidden by',
    'rests on',
  ];
  const clauses = [
    'I only noticed it when the tool was unavailable and I had to work the old way',
    'nobody in my team could say who had actually decided',
    'it was fine until the first time it mattered',
    'we kept using the word as if everyone meant the same thing by it',
    'I trust the process more than I trust any single answer it gives me',
    'the people who built it were not the people who had to live with it',
    'part of me wants to know how it works and part of me does not',
  ];
  const statement = () => {
    const n = 1 + Math.floor(rand() * 3);
    return Array.from({ length: n }, () => `${pick(clauses)}.`)
      .join(' ')
      .slice(0, 300);
  };

  // Hubs first: low indexes are favoured, so a few concepts connect to many.
  const concept = () => `d-c${Math.floor(rand() * rand() * concepts.length)}`;
  const distinct = (n: number) => {
    const out = new Set<string>();
    while (out.size < n) out.add(concept());
    return [...out];
  };

  const contributions = Array.from({ length: 85 }, (_, i) => {
    const size = i < 57 ? 2 : i < 71 ? 3 : i < 80 ? 4 : 5;
    return {
      id: `d-k${i}`,
      kind: pick(kinds),
      concepts: distinct(size),
      // Three of them carry no quote, spread through the list rather than bunched.
      ...(i % 29 === 7 ? {} : { statement: statement() }),
    };
  });

  return { originPrompts: [], concepts, contributions };
})();
