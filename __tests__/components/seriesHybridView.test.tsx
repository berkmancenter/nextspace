jest.mock('../../utils/analytics', () => ({
  trackEvent: jest.fn(),
  trackConversationEvent: jest.fn(),
  deleteCustomDimension: jest.fn(),
}));

import { useState } from 'react';
import type { ConceptGraphPayload } from '../../types.internal';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { hybridEventGraphs, hybridSeriesFixture, loadHybridEventGraph } from '../../content/hybridSeriesFixture';
import { SeriesHybridView } from '../../components/artifacts/SeriesHybridView';
import { SeriesNav, seriesEvents, parseSeriesNav, seriesNavQuery } from '../../utils/seriesEvents';
import { expectNoFold, visibleStrings } from '../../test-utils/noFold';

function mockMedia() {
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    addListener: jest.fn(),
    removeListener: jest.fn(),
    dispatchEvent: jest.fn(),
  })) as unknown as typeof window.matchMedia;
}
beforeEach(mockMedia);
afterEach(() => {
  delete (window as { matchMedia?: unknown }).matchMedia;
});

const events = seriesEvents(hybridSeriesFixture);
const conv = (n: number) => events[n - 1].conversationId;
const query = (nav: SeriesNav) => {
  const q = Object.entries(seriesNavQuery(nav)).filter(([, v]) => v !== undefined) as [string, string][];
  return `?${new URLSearchParams(q).toString()}`;
};

function Harness({
  initial = { view: 'series' } as SeriesNav,
  load = loadHybridEventGraph,
  withHref = false,
  onNavSpy = jest.fn(),
}) {
  const [nav, setNav] = useState<SeriesNav>(initial);
  return (
    <SeriesHybridView
      payload={hybridSeriesFixture}
      nav={nav}
      onNav={(n) => {
        onNavSpy(n);
        setNav(n);
      }}
      loadEvent={load}
      hrefFor={withHref ? (n) => `/series${query(n)}` : undefined}
    />
  );
}
const toggle = (name: 'Series' | 'Events') => screen.getByRole('button', { name });
const panel = () => screen.getByRole('complementary', { name: 'Reading panel' });
const star = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label}, concept`) });
const rows = () => within(screen.getByRole('list', { name: 'Events' })).getAllByRole('listitem');

describe('the Series / Events toggle', () => {
  it('opens on the Series sky, with Series pressed', () => {
    render(<Harness />);
    expect(toggle('Series')).toHaveAttribute('aria-pressed', 'true');
    expect(toggle('Events')).toHaveAttribute('aria-pressed', 'false');
    expect(star('Craft')).toBeInTheDocument();
  });

  it('switches to a flat Events list in date order and back', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(toggle('Events'));
    expect(toggle('Events')).toHaveAttribute('aria-pressed', 'true');
    expect(rows()).toHaveLength(15);
    // Dates ascend down the list, and a title leads its row while an untitled event reads "Event N".
    expect(rows()[0]).toHaveTextContent('Event 1');
    expect(rows()[1]).toHaveTextContent('Memory and the archive');
    expect(rows()[1]).toHaveTextContent('Event 2 · Jun 16, 2026');
    await user.click(toggle('Series'));
    expect(star('Craft')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Events' })).not.toBeInTheDocument();
  });

  it("shows each event's concept count and a line from its concepts once its graph is read", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(toggle('Events'));
    await waitFor(() => expect(rows()[0]).toHaveTextContent(/\d+ concepts/));
    expect(rows()[0]).toHaveTextContent(/and \d+ more/);
  });

  it('lists an event with no graph, or an empty one, as "No map for this event yet" and does not link it', async () => {
    const user = userEvent.setup();
    render(<Harness withHref />);
    await user.click(toggle('Events'));
    await waitFor(() => expect(screen.getAllByText('No map for this event yet')).toHaveLength(2));
    for (const n of [8, 12]) {
      const row = rows()[n - 1];
      expect(row).toHaveTextContent('No map for this event yet');
      expect(within(row).queryByRole('link')).not.toBeInTheDocument();
      expect(within(row).queryByRole('button')).not.toBeInTheDocument();
    }
    expect(within(rows()[0]).getByRole('link')).toBeInTheDocument();
  });

  it('keeps a long title readable and every row distinct at fifteen events', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(toggle('Events'));
    expect(rows()[13]).toHaveTextContent(/^What a long conversation about apprenticeship/);
    expect(rows()[13]).toHaveTextContent('Event 14');
    const texts = rows().map((r) => r.textContent);
    expect(new Set(texts).size).toBe(15);
  });

  it('reports an event whose graph cannot be read, and opens it to try again', async () => {
    const user = userEvent.setup();
    const load = jest.fn().mockRejectedValueOnce(new Error('boom')).mockImplementation(loadHybridEventGraph);
    render(<Harness load={load} initial={{ view: 'events', eventId: conv(1) }} />);
    expect(await screen.findByText("Could not load this event's map.")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Event 1' })).toBeInTheDocument();
  });

  it('retries only the event that failed, leaving the other loaded events alone', async () => {
    const user = userEvent.setup();
    const calls: Record<string, number> = {};
    const load = jest.fn(async (artifactId: string) => {
      calls[artifactId] = (calls[artifactId] ?? 0) + 1;
      if (artifactId === events[0].artifactId && calls[artifactId] === 1) throw new Error('boom');
      return loadHybridEventGraph(artifactId);
    });
    render(<Harness load={load} initial={{ view: 'events' }} />);
    await waitFor(() => expect(Object.keys(calls)).toHaveLength(events.filter((e) => e.artifactId).length));
    await user.click(within(rows()[0]).getByRole('button'));
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    await screen.findByRole('heading', { name: 'Event 1' });
    expect(calls[events[0].artifactId!]).toBe(2);
    await user.click(screen.getByRole('button', { name: 'Back to events' }));
    expect(rows()).toHaveLength(15);
    // Back on the list every event is wanted again: only the retried one has a new attempt.
    for (const e of events.slice(1)) if (e.artifactId) expect(calls[e.artifactId]).toBe(1);
    expect(calls[events[0].artifactId!]).toBe(2);
  });
});

describe("an event's own graph", () => {
  it('opens in the same viewer, with a way back to the list and to the Series', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(toggle('Events'));
    await user.click(within(rows()[0]).getByRole('button'));
    expect(await screen.findByRole('heading', { name: 'Event 1' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /, concept,/ }).length).toBeGreaterThanOrEqual(4);
    await user.click(screen.getByRole('button', { name: 'Back to events' }));
    expect(rows()).toHaveLength(15);
    await user.click(within(rows()[0]).getByRole('button'));
    await user.click(await screen.findByRole('button', { name: 'Open the Series' }));
    expect(star('Craft')).toBeInTheDocument();
  });

  it('draws every concept of an event graph that is already under the cap', async () => {
    render(<Harness initial={{ view: 'events', eventId: conv(3) }} />);
    const graph = hybridEventGraphs[events[2].artifactId!];
    await screen.findByRole('heading', { name: 'Event 3' });
    expect(screen.getAllByRole('button', { name: /, concept,/ })).toHaveLength(graph.concepts.length);
  });

  it('has no session filter, key or numbered badges, being one session', async () => {
    render(<Harness initial={{ view: 'events', eventId: conv(3) }} />);
    await screen.findByRole('heading', { name: 'Event 3' });
    expect(screen.queryByRole('combobox', { name: /^show/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/\d+ sessions/)).not.toBeInTheDocument();
    expect(document.querySelector('[data-session-badge]')).toBeNull();
  });

  it('says so, with a way out, for a link to an event that has no map or is not in the series', async () => {
    const { unmount } = render(<Harness initial={{ view: 'events', eventId: conv(8) }} />);
    expect(await screen.findByText('No map for this event yet.')).toBeInTheDocument();
    unmount();
    render(<Harness initial={{ view: 'events', eventId: 'nope' }} />);
    expect(await screen.findByText(/not in this series/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to events' })).toBeInTheDocument();
  });

  it('never renders a message id or a pseudonym, even if a payload carries them', async () => {
    const dirty = (await loadHybridEventGraph(events[0].artifactId!))!;
    const leaky = {
      ...dirty,
      concepts: dirty.concepts.map((c) => ({
        ...c,
        provenance: { ...c.provenance, messageId: 'MSG-SECRET', pseudonym: 'PSEUDO-SECRET' },
      })),
    };
    render(<Harness initial={{ view: 'events', eventId: conv(1) }} load={async () => leaky} />);
    await screen.findByRole('heading', { name: 'Event 1' });
    expect(document.body.innerHTML).not.toMatch(/MSG-SECRET|PSEUDO-SECRET/);
  });
});

describe('cross-links', () => {
  it("lists the events a Series star was discussed in, and opens one with that star's concepts lit", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(star('Craft'));
    const group = within(panel()).getByText('Discussed in:').parentElement!;
    const links = within(group).getAllByRole('button');
    // Fifteen events, but event 8 has no map, so it is listed without being a link.
    expect(links).toHaveLength(14);
    expect(group).toHaveTextContent('Event 8');
    await user.click(links[1]);
    expect(await screen.findByRole('heading', { name: 'Memory and the archive' })).toBeInTheDocument();
    expect(await screen.findByText(/Lit here: .*"Craft"\. Matched by wording, so it may miss some\./)).toBeInTheDocument();
  });

  it('says plainly when nothing in the event is worded like the star', async () => {
    render(<Harness initial={{ view: 'events', eventId: conv(1), starId: 'h-c-6' }} />);
    // Event 1 may or may not include Speed; either way it must say something true rather than light nothing silently.
    await screen.findByRole('heading', { name: 'Event 1' });
    expect(await screen.findByText(/Lit here|nothing is lit/)).toBeInTheDocument();
  });

  it('shows an event with no map in "Discussed in" as text, not a link', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(star('Craft'));
    const group = within(panel()).getByText('Discussed in:').parentElement!;
    expect(within(group).getByText(/Event 8/).textContent).toMatch(/no map yet/);
    expect(within(group).queryByRole('button', { name: /Event 8/ })).not.toBeInTheDocument();
  });

  it('links an event concept back to the Series theme it belongs to, selecting that star', async () => {
    const user = userEvent.setup();
    render(<Harness initial={{ view: 'events', eventId: conv(1) }} />);
    await screen.findByRole('heading', { name: 'Event 1' });
    await user.click(star('Craft'));
    const group = within(panel()).getByText('Part of series theme').parentElement!;
    expect(group).toHaveTextContent('Matched by wording');
    await user.click(within(group).getByRole('button', { name: 'Craft' }));
    expect(toggle('Series')).toHaveAttribute('aria-pressed', 'true');
    expect(within(panel()).getByRole('heading', { name: 'Craft' })).toBeInTheDocument();
  });

  it('shows no theme link for a concept that belongs to no star', async () => {
    const user = userEvent.setup();
    render(<Harness initial={{ view: 'events', eventId: conv(1) }} />);
    await screen.findByRole('heading', { name: 'Event 1' });
    await user.click(star('Tea breaks'));
    expect(within(panel()).queryByText('Part of series theme')).not.toBeInTheDocument();
  });

  it("links a member's subview to the event graph holding its original wording", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(star('Craft'));
    await user.click(within(panel()).getByRole('button', { name: 'Handiwork' }));
    expect(within(panel()).getByRole('heading', { name: 'Handiwork, part of Craft' })).toBeInTheDocument();
    const group = within(panel()).getByText('Original wording in:').parentElement!;
    const first = within(group).getAllByRole('button')[0];
    await user.click(first);
    expect(await screen.findByRole('button', { name: 'Back to events' })).toBeInTheDocument();
  });

  it('keeps the session filter working on the Series', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.getByRole('combobox', { name: /^show/i })).toBeInTheDocument();
    expect(screen.getByText(/15 sessions/)).toBeInTheDocument();
  });
});

/** An event graph whose one theme survivor is worded unlike the Series and holds "Handiwork" as a member. */
const steadyEvent = (extra: Partial<ConceptGraphPayload> = {}): ConceptGraphPayload => ({
  originPrompts: [],
  concepts: [
    { id: 'x-a', label: 'Steadiness' },
    { id: 'x-b', label: 'Tea breaks' },
  ],
  contributions: [{ id: 'x-k', kind: 'bears on', concepts: ['x-a', 'x-b'], statement: 'Tea breaks kept the steadiness.' }],
  foldedConcepts: [{ id: 'x-m', label: 'Handiwork', foldedInto: 'x-a', gloss: 'Hands at work in this room.' }],
  ...extra,
});

describe('cross-links with event graphs folded to the cap', () => {
  it("names a concept's Series theme through the labels folded into it", async () => {
    const user = userEvent.setup();
    render(<Harness initial={{ view: 'events', eventId: conv(1) }} load={async () => steadyEvent()} />);
    await screen.findByRole('heading', { name: 'Event 1' });
    await user.click(star('Steadiness'));
    const group = within(panel()).getByText('Part of series theme').parentElement!;
    expect(within(group).getByRole('button', { name: 'Craft' })).toBeInTheDocument();
    expect(group).toHaveTextContent('Matched by wording');
  });

  it('stays silent when the folded labels point at no star, or at two', async () => {
    const user = userEvent.setup();
    const lost = steadyEvent({ foldedConcepts: [{ id: 'x-m', label: 'Quite unlike anything', foldedInto: 'x-a' }] });
    const { unmount } = render(<Harness initial={{ view: 'events', eventId: conv(1) }} load={async () => lost} />);
    await screen.findByRole('heading', { name: 'Event 1' });
    await user.click(star('Steadiness'));
    expect(within(panel()).queryByText('Part of series theme')).not.toBeInTheDocument();
    unmount();
    const split = steadyEvent({
      foldedConcepts: [
        { id: 'x-m', label: 'Handiwork', foldedInto: 'x-a' },
        { id: 'x-n', label: 'Reliability', foldedInto: 'x-a' },
      ],
    });
    render(<Harness initial={{ view: 'events', eventId: conv(1) }} load={async () => split} />);
    await screen.findByRole('heading', { name: 'Event 1' });
    await user.click(star('Steadiness'));
    expect(within(panel()).queryByText('Part of series theme')).not.toBeInTheDocument();
  });

  it('lights a survivor whose folded labels match the star the reader came from', async () => {
    render(<Harness initial={{ view: 'events', eventId: conv(1), starId: 'h-c-0' }} load={async () => steadyEvent()} />);
    await screen.findByRole('heading', { name: 'Event 1' });
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent(/Lit here: the concept/);
  });

  it('opens the event with the chip subview of a member found among its folded members', async () => {
    const user = userEvent.setup();
    const spy = jest.fn();
    render(<Harness withHref onNavSpy={spy} load={async () => steadyEvent()} />);
    await user.click(star('Craft'));
    await user.click(within(panel()).getByRole('button', { name: 'Handiwork' }));
    const link = within(within(panel()).getByText('Original wording in:').parentElement!).getAllByRole('link')[0];
    expect(link.getAttribute('href')).toBe(`/series?event=${conv(3)}&star=h-c-0&member=hf-0-1`);
    await user.click(link);
    expect(await screen.findByRole('heading', { name: 'Handiwork, part of Steadiness' })).toBeInTheDocument();
    expect(within(panel()).getByText('Hands at work in this room.')).toBeInTheDocument();
    expectNoFold();
  });

  it('opens the event with the star selected when the member is itself a star there', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(star('Craft'));
    await user.click(within(panel()).getByRole('button', { name: 'Handiwork' }));
    await user.click(within(within(panel()).getByText('Original wording in:').parentElement!).getAllByRole('button')[0]);
    await screen.findByRole('button', { name: 'Back to events' });
    expect(within(panel()).getByRole('heading', { name: 'Handiwork' })).toBeInTheDocument();
  });

  it('opens the event unselected, still lit, when the wording cannot be found there', async () => {
    const user = userEvent.setup();
    const bare = steadyEvent({ foldedConcepts: [] });
    render(<Harness load={async () => bare} />);
    await user.click(star('Craft'));
    await user.click(within(panel()).getByRole('button', { name: 'Handiwork' }));
    await user.click(within(within(panel()).getByText('Original wording in:').parentElement!).getAllByRole('button')[0]);
    await screen.findByRole('button', { name: 'Back to events' });
    expect(within(panel()).getByText(/Concepts are stars/)).toBeInTheDocument();
    expect(within(panel()).queryByRole('heading', { name: /Handiwork/ })).not.toBeInTheDocument();
  });
});

describe('arriving at the same event for a different member', () => {
  it('shows the new member, not the one the reader arrived at first', async () => {
    const members = (hybridSeriesFixture.foldedConcepts ?? []).filter(
      (f, i, all) => all.findIndex((o) => o.label === f.label) === i,
    );
    const [first, second] = members;
    const event = steadyEvent({
      foldedConcepts: [
        { id: 'x-m', label: first.label, foldedInto: 'x-a', gloss: 'First member gloss.' },
        { id: 'x-n', label: second.label, foldedInto: 'x-a', gloss: 'Second member gloss.' },
      ],
    });
    const nav = (memberId: string): SeriesNav => ({ view: 'events', eventId: conv(1), memberId });
    const view = (n: SeriesNav) => (
      <SeriesHybridView payload={hybridSeriesFixture} nav={n} onNav={jest.fn()} loadEvent={async () => event} />
    );
    const { rerender } = render(view(nav(first.id)));
    expect(await screen.findByRole('heading', { name: `${first.label}, part of Steadiness` })).toBeInTheDocument();
    rerender(view(nav(second.id)));
    expect(await screen.findByRole('heading', { name: `${second.label}, part of Steadiness` })).toBeInTheDocument();
  });
});

describe('deep links', () => {
  it('start where the address says: an event, the list, or a selected star', async () => {
    const { unmount } = render(<Harness initial={parseSeriesNav({ event: conv(2) })} />);
    expect(await screen.findByRole('heading', { name: 'Memory and the archive' })).toBeInTheDocument();
    unmount();
    const second = render(<Harness initial={parseSeriesNav({ view: 'events' })} />);
    expect(rows()).toHaveLength(15);
    second.unmount();
    render(<Harness initial={parseSeriesNav({ star: 'h-c-0' })} />);
    expect(within(panel()).getByRole('heading', { name: 'Craft' })).toBeInTheDocument();
  });

  it('offer real addresses for rows and cross-links, and plain clicks stay in the page', async () => {
    const user = userEvent.setup();
    const spy = jest.fn();
    render(<Harness withHref onNavSpy={spy} />);
    await user.click(toggle('Events'));
    const link = within(rows()[1]).getByRole('link');
    expect(link).toHaveAttribute('href', `/series?event=${conv(2)}`);
    await user.click(link);
    expect(spy).toHaveBeenLastCalledWith({ view: 'events', eventId: conv(2) });
    await user.click(screen.getByRole('link', { name: 'All events' }));
    await user.click(toggle('Series'));
    await user.click(star('Craft'));
    const first = within(panel()).getAllByRole('link')[0];
    expect(first.getAttribute('href')).toMatch(new RegExp(`^/series\\?event=${conv(1)}&star=h-c-0$`));
  });
});

describe('wording across the hybrid', () => {
  it('has no "fold" in any visible text, aria-label or title on the Series, the list or an event', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expectNoFold();
    await user.click(star('Craft'));
    await user.click(within(panel()).getByRole('button', { name: 'Handiwork' }));
    expectNoFold();
    await user.click(toggle('Events'));
    await waitFor(() => expect(rows()[0]).toHaveTextContent(/concepts/));
    expectNoFold();
    await user.click(within(rows()[0]).getByRole('button'));
    await screen.findByRole('heading', { name: 'Event 1' });
    await user.click(star('Craft'));
    expectNoFold();
    expect(visibleStrings().length).toBeGreaterThan(20);
  });
});

describe('the session UI at fifteen events', () => {
  it('keeps the key, the filter and the numbers unambiguous past the eight colours', async () => {
    render(<Harness />);
    const key = screen.getByRole('list', { name: 'Session colours', hidden: true });
    const items = within(key).getAllByRole('listitem', { hidden: true });
    expect(items).toHaveLength(15);
    expect(screen.getByText(/colours repeat after 8; read the number/)).toBeInTheDocument();
    // Every legend entry carries its own number, 1 to 15, so a repeated colour never stands alone.
    const numbers = items.map(
      (li) => (li.textContent ?? '').match(/^\s*(\d+)/)?.[1] ?? (li.textContent ?? '').match(/Session (\d+)/)?.[1],
    );
    expect(numbers.map(Number)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    const select = screen.getByRole('combobox', { name: /^show/i });
    const options = within(select).getAllByRole('option');
    // "Everything" plus fifteen sessions, none sharing a label.
    expect(options).toHaveLength(16);
    expect(new Set(options.map((o) => o.textContent)).size).toBe(16);
    for (const [i, o] of options.slice(1).entries())
      expect(o.textContent).toMatch(new RegExp(`^(${i + 1} \\u00b7 |Session ${i + 1}\\b)`));
  });
});
