jest.mock('../../utils/analytics', () => ({
  trackEvent: jest.fn(),
  trackConversationEvent: jest.fn(),
  deleteCustomDimension: jest.fn(),
}));

import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  HYBRID_EVENT_CAP,
  HYBRID_SMALL_EVENT,
  hybridEventGraphs,
  hybridSeriesFixture,
  loadHybridEventGraph,
} from '../../content/hybridSeriesFixture';
import { SeriesHybridView } from '../../components/artifacts/SeriesHybridView';
import { SeriesNav, seriesEvents } from '../../utils/seriesEvents';
import { expectNoFold } from '../../test-utils/noFold';

/* A single event's own graph is capped like the series now, so it opens with all of the folded-detail features
   and none of the series-only ones. Event 1 has a group of ten records on Craft (more than a ring draws). */

function mockMedia(narrow = false) {
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: narrow && /max-width/.test(query),
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    addListener: jest.fn(),
    removeListener: jest.fn(),
    dispatchEvent: jest.fn(),
  })) as unknown as typeof window.matchMedia;
}
beforeEach(() => mockMedia());
afterEach(() => {
  delete (window as { matchMedia?: unknown }).matchMedia;
});

const events = seriesEvents(hybridSeriesFixture);
const graphOf = (n: number) => hybridEventGraphs[events[n - 1].artifactId!];

function Open({ n }: { n: number }) {
  const [nav, setNav] = useState<SeriesNav>({ view: 'events', eventId: events[n - 1].conversationId });
  return <SeriesHybridView payload={hybridSeriesFixture} nav={nav} onNav={setNav} loadEvent={loadHybridEventGraph} />;
}
const panel = () => screen.getByRole('complementary', { name: 'Reading panel' });
const star = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label}, concept`) });
const opened = async (n: number) => {
  const view = render(<Open n={n} />);
  await screen.findByRole('button', { name: 'Back to events' });
  await screen.findAllByRole('button', { name: /, concept,/ });
  return view;
};

describe("an event's own capped graph", () => {
  it('draws at most the cap, with a satellite marker on each star that encompasses others', async () => {
    const { container } = await opened(1);
    expect(graphOf(1).concepts).toHaveLength(HYBRID_EVENT_CAP);
    expect(screen.getAllByRole('button', { name: /, concept,/ })).toHaveLength(HYBRID_EVENT_CAP);
    const withFolds = new Set((graphOf(1).foldedConcepts ?? []).map((f) => f.foldedInto));
    expect(container.querySelectorAll('[data-fold-marker]')).toHaveLength(withFolds.size);
    expect(star('Craft')).toHaveAttribute('aria-label', expect.stringMatching(/also encompasses 10/));
  });

  it('opens "Also encompasses" chips into a subview with that member\'s statements, and back', async () => {
    const user = userEvent.setup();
    await opened(1);
    await user.click(star('Craft'));
    expect(within(panel()).getByText('Also encompasses')).toBeInTheDocument();
    await user.click(within(panel()).getByRole('button', { name: 'Handiwork' }));
    expect(within(panel()).getByRole('heading', { name: 'Handiwork, part of Craft' })).toBeInTheDocument();
    expect(within(panel()).getByText(/a remark about how Craft and Ownership meet/)).toBeInTheDocument();
    expectNoFold();
    await user.click(within(panel()).getByRole('button', { name: 'Back to Craft' }));
    expect(within(panel()).getByRole('heading', { name: 'Craft' })).toBeInTheDocument();
  });

  it('shows inside: a ring of eight members and the rest counted, with a child opening its subview', async () => {
    const user = userEvent.setup();
    const { container } = await opened(1);
    await user.click(star('Craft'));
    await user.click(within(panel()).getByRole('button', { name: 'Show inside' }));
    expect(container.querySelectorAll('[data-folded-id]')).toHaveLength(8);
    expect(container.querySelector('[data-fold-ring]')).toHaveTextContent('+2 in panel');
    expectNoFold();
    await user.click(container.querySelector('[data-folded-id]') as Element);
    expect(within(panel()).getByRole('heading', { name: /, part of Craft$/ })).toBeInTheDocument();
  });

  it('nests the members in the outline and searches over them', async () => {
    const user = userEvent.setup();
    await opened(1);
    await user.click(screen.getByRole('button', { name: 'List' }));
    const outline = screen.getByRole('button', { name: /Also encompasses 10/ });
    expect(outline).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Handiwork' })).toBeInTheDocument();
    expectNoFold();
    await user.type(screen.getByRole('combobox', { name: 'Search concepts' }), 'handi');
    const hit = screen.getByRole('option', { name: /Handiwork/ });
    expect(hit).toHaveTextContent('part of Craft');
    await user.click(hit);
    expect(within(panel()).getByRole('heading', { name: 'Handiwork, part of Craft' })).toBeInTheDocument();
    expectNoFold();
  }, 30000);

  it('collapses the outline on a phone, as the series does', async () => {
    mockMedia(true);
    render(<Open n={1} />);
    expect(await screen.findByRole('button', { name: /Also encompasses 10/ })).toHaveAttribute('aria-expanded', 'false');
  });

  it('has none of the series-only affordances: no session filter, key, badges or session dots', async () => {
    const user = userEvent.setup();
    const { container } = await opened(1);
    expect(screen.queryByRole('combobox', { name: /^show/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Session colours', hidden: true })).not.toBeInTheDocument();
    expect(screen.queryByText(/\d+ sessions/)).not.toBeInTheDocument();
    expect(container.querySelector('[data-session-badge]')).toBeNull();
    await user.click(star('Craft'));
    await user.click(within(panel()).getByRole('button', { name: 'Handiwork' }));
    expect(within(panel()).queryByRole('img', { name: /Session/ })).not.toBeInTheDocument();
    expect(container.querySelector('[data-session-badge]')).toBeNull();
  });

  it('leaves a graph at or under the cap plain: no moons, no chips, no Show inside', async () => {
    const user = userEvent.setup();
    const { container } = await opened(HYBRID_SMALL_EVENT + 1);
    expect(graphOf(HYBRID_SMALL_EVENT + 1).foldedConcepts).toBeUndefined();
    expect(container.querySelectorAll('[data-fold-marker]')).toHaveLength(0);
    await user.click(screen.getAllByRole('button', { name: /, concept,/ })[0]);
    expect(within(panel()).queryByText('Also encompasses')).not.toBeInTheDocument();
    expect(within(panel()).queryByRole('button', { name: 'Show inside' })).not.toBeInTheDocument();
  });

  it('never reads a message id or pseudonym injected into a folded record', async () => {
    const user = userEvent.setup();
    const base = (await loadHybridEventGraph(events[0].artifactId!))!;
    const leaky = {
      ...base,
      foldedConcepts: base.foldedConcepts!.map((f) => ({
        ...f,
        provenance: { messageId: 'MSG-SECRET', pseudonym: 'PSEUDO-SECRET' },
      })),
    };
    render(
      <SeriesHybridView
        payload={hybridSeriesFixture}
        nav={{ view: 'events', eventId: events[0].conversationId }}
        onNav={jest.fn()}
        loadEvent={async () => leaky}
      />,
    );
    await screen.findAllByRole('button', { name: /, concept,/ });
    await user.click(star('Craft'));
    await user.click(within(panel()).getByRole('button', { name: 'Handiwork' }));
    expect(document.body.innerHTML).not.toMatch(/MSG-SECRET|PSEUDO-SECRET/);
  });
});

describe('the Events list with capped event graphs', () => {
  it('counts the concepts the event graph draws, which is the cap, and names the small one by its own count', async () => {
    render(<Open n={1} />);
    await screen.findByRole('button', { name: 'Back to events' });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Back to events' }));
    const rows = () => within(screen.getByRole('list', { name: 'Events' })).getAllByRole('listitem');
    await waitFor(() => expect(rows()[2]).toHaveTextContent(/\d+ concepts/));
    await waitFor(() => expect(rows()[0]).toHaveTextContent(`${HYBRID_EVENT_CAP} concepts`));
    expect(rows()[HYBRID_SMALL_EVENT]).toHaveTextContent(`${graphOf(HYBRID_SMALL_EVENT + 1).concepts.length} concepts`);
    expect(graphOf(HYBRID_SMALL_EVENT + 1).concepts.length).toBeLessThan(HYBRID_EVENT_CAP);
    expect(rows()[0]).not.toHaveTextContent(/themes|detailed/);
    expectNoFold();
  });
});
