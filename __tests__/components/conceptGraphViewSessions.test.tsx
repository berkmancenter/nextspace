jest.mock('../../utils/analytics', () => ({
  trackEvent: jest.fn(),
  trackConversationEvent: jest.fn(),
  deleteCustomDimension: jest.fn(),
}));

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  eventSeriesConceptGraphFixture,
  foldedConceptGraphFixture,
  longSeriesConceptGraphFixture,
} from '../../content/conceptGraphFixture';
import { ConceptGraphView } from '../../components/artifacts/ConceptGraphView';
import { groupByMonth } from '../../components/artifacts/sky/SkyControls';
import { buildScene, sessionOptionLabel, sessionSummary } from '../../components/artifacts/sky/scene';

function mockMedia({ narrow = false } = {}) {
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: query.includes('max-width') ? narrow : false,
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

const panel = () => screen.getByRole('complementary', { name: 'Reading panel' });
const star = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label}, concept`) });

describe('many sessions', () => {
  const event = eventSeriesConceptGraphFixture;

  it('numbers sessions in order and collapses runs', () => {
    expect(sessionSummary([2])).toBe('Session 3');
    expect(sessionSummary([0, 1])).toBe('Session 1, Session 2');
    expect(sessionSummary([5, 0, 2, 3, 1])).toBe('Sessions 1–4, 6');
    expect(sessionSummary([0, 2, 4])).toBe('Sessions 1, 3, 5');
  });

  it('leads a titled session with its number, and leaves a numbered label alone', () => {
    const scene = buildScene(event);
    expect(sessionOptionLabel(scene, 1)).toBe('2 · Memory and the archive');
    expect(sessionOptionLabel(scene, 0)).toBe('Session 1 · Sep 8');
  });

  it('draws one ring arc per event a star came up in, from one in a single event to all six', () => {
    const { container } = render(<ConceptGraphView payload={event} />);
    const arcs = (id: string) =>
      [...container.querySelector(`[data-concept-id="${id}"]`)!.querySelectorAll('[stroke]')].filter((el) =>
        el.getAttribute('stroke')!.startsWith('var(--cg-session-'),
      ).length;
    expect(arcs('e-c-craft')).toBe(6);
    expect(arcs('e-c-memory')).toBe(2);
    expect(arcs('e-c-speed')).toBe(1);
  });

  it('shows the six events in a flat Show menu, and filters to one', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={event} />);
    const select = screen.getByRole('combobox', { name: /Show/ }) as HTMLSelectElement;
    expect(select.querySelectorAll('optgroup')).toHaveLength(0);
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'Full series',
      'Session 1 \u00b7 Sep 8',
      'Memory and the archive',
      'Session 3 \u00b7 Sep 29',
      'Session 4 \u00b7 Oct 6',
      'Craft after automation',
      'Session 6 \u00b7 Oct 27',
    ]);
    await user.selectOptions(select, '5');
    expect(select.value).toBe('5');
  });

  it('groups the Show menu by month past six sessions, each option led by its number', () => {
    render(<ConceptGraphView payload={longSeriesConceptGraphFixture} />);
    const select = screen.getByRole('combobox', { name: /Show/ }) as HTMLSelectElement;
    const groups = [...select.querySelectorAll('optgroup')];
    expect(groups.map((g) => g.label)).toEqual(['Aug 2026', 'Sep 2026', 'Oct 2026']);
    expect(groups.map((g) => g.querySelectorAll('option').length)).toEqual([3, 3, 3]);
    expect(select.options).toHaveLength(10);
  });

  it('puts undated sessions in a last group', () => {
    const scene = { sessionMonths: ['Oct 2026', '', 'Sep 2026', 'Oct 2026'] };
    expect(groupByMonth(scene, [0, 1, 2, 3])).toEqual([
      ['Oct 2026', [0, 3]],
      ['Sep 2026', [2]],
      ['', [1]],
    ]);
  });

  it('keeps the legend open up to six sessions and folds it into a disclosure past that', () => {
    const { unmount } = render(<ConceptGraphView payload={event} />);
    expect(document.querySelector('details')).not.toBeInTheDocument();
    const key = screen.getByRole('list', { name: 'Session colours' });
    expect(within(key).getAllByRole('listitem')).toHaveLength(6);
    expect(key.querySelectorAll('[data-session-badge]')).toHaveLength(6);
    unmount();

    render(<ConceptGraphView payload={longSeriesConceptGraphFixture} />);
    const details = document.querySelector('details') as HTMLDetailsElement;
    expect(details).toBeInTheDocument();
    expect(details.querySelector('summary')).toHaveTextContent(/colours repeat after 8.*9 sessions/);
    expect(within(details).getAllByRole('listitem')).toHaveLength(9);
    // Ninth session: its colour is the first's again (see the ring test in conceptGraphView), the number tells it apart.
    const nine = details.querySelector('[data-session-badge="9"]') as HTMLElement;
    expect(nine).toHaveTextContent('9');
  });

  it('marks a folded member with a numbered badge per event, never colour alone', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={event} />);
    await user.click(star('Craft'));
    await user.click(within(panel()).getByRole('button', { name: 'Making' }));
    const came = within(panel()).getByRole('img', { name: 'Came up in Sessions 1–6' });
    expect([...came.querySelectorAll('[data-session-badge]')].map((b) => b.textContent)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
    ]);
    await user.click(within(panel()).getByRole('button', { name: 'Back to Craft' }));
    await user.click(within(panel()).getByRole('button', { name: 'Skill' }));
    expect(within(panel()).getByRole('img', { name: 'Came up in Sessions 1, 3, 4, 6' })).toBeInTheDocument();
  });

  it('lists a star in many events compactly in the outline', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={event} />);
    await user.click(screen.getByRole('button', { name: 'List' }));
    const craft = screen.getByRole('button', { name: 'Craft' }).closest('li') as HTMLElement;
    expect(craft).toHaveTextContent('Sessions 1–6');
    const authorship = screen.getByRole('button', { name: 'Authorship' }).closest('li') as HTMLElement;
    expect(authorship).toHaveTextContent('Session 1, Session 3');
  });

  it('marks the chips that came up in the filtered event', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={event} />);
    await user.selectOptions(screen.getByRole('combobox', { name: /Show/ }), '4');
    await user.click(star('Craft'));
    expect(
      within(panel()).getByRole('button', { name: /^Handiwork, came up in Craft after automation$/ }),
    ).toBeInTheDocument();
    expect(within(panel()).getByRole('button', { name: 'Skill' })).not.toHaveAttribute('data-in-session');
  });

  it('never renders a message id or a pseudonym, even when the payload carries them', () => {
    const tainted = {
      ...event,
      contributions: event.contributions.map((k) => ({
        ...k,
        messageId: 'MSG-LEAK-1',
        pseudonym: 'Pseudonym Leak',
      })),
      concepts: event.concepts.map((c) => ({ ...c, pseudonym: 'Pseudonym Leak' })),
    } as typeof event;
    const { container } = render(<ConceptGraphView payload={tainted} />);
    expect(container.innerHTML).not.toMatch(/MSG-LEAK|Pseudonym Leak/);
  });
});
