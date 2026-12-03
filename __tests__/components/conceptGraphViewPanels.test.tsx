jest.mock('../../utils/analytics', () => ({
  trackEvent: jest.fn(),
  trackConversationEvent: jest.fn(),
  deleteCustomDimension: jest.fn(),
}));

import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  denseConceptGraphFixture,
  foldedConceptGraphFixture,
  seriesConceptGraphFixture,
} from '../../content/conceptGraphFixture';
import { ConceptGraphView } from '../../components/artifacts/ConceptGraphView';
import { ConceptGraphPayload } from '../../types.internal';

/* Panel, hover-card, filter and list behaviours the main view suite does not reach: the panel's
   variants (prompt text that needs shortening, a prompt that led nowhere, a summary-only
   contribution with an origin), the hover card per kind, and the list's empty and singular wording. */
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

const LONG_PROMPT =
  'What would it take for you to hand a decision that matters to you over to a system you cannot question?';

const graph: ConceptGraphPayload = {
  originPrompts: [
    { id: 'p-long', text: LONG_PROMPT },
    { id: 'p-only-contribution', text: 'Where does it break?' },
    { id: 'p-nothing', text: 'Anything else?' },
  ],
  concepts: [
    { id: 'c-a', label: 'Autonomy', origin: 'p-long' },
    { id: 'c-b', label: 'Oversight' },
    { id: 'c-c', label: 'Recourse' },
  ],
  contributions: [
    // Summary only, with an origin: a dashed line.
    { id: 'k-summary', kind: 'strains', concepts: ['c-a', 'c-b'], origin: 'p-only-contribution' },
    // Quote, no origin: a diamond.
    { id: 'k-quote', kind: 'needs', concepts: ['c-a', 'c-b', 'c-c'], statement: 'Somebody has to be able to say no.' },
  ],
};

describe('the concept panel', () => {
  it('shortens a long origin prompt on its chip, which still opens the whole prompt', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={graph} />);

    await user.click(star('Autonomy'));
    const chip = within(panel()).getByRole('button', { name: /^What would it take/ });
    expect(chip.textContent).toHaveLength(70);
    expect(chip.textContent?.endsWith('…')).toBe(true);

    await user.click(chip);
    expect(within(panel()).getByRole('heading', { name: LONG_PROMPT })).toBeInTheDocument();
  });

  it('leaves out the origin section for a concept with no origin, and lists only the contributions it touches', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={graph} />);

    await user.click(star('Recourse'));
    expect(within(panel()).queryByText('Origin prompt')).not.toBeInTheDocument();
    expect(within(panel()).getByRole('button', { name: 'Needs' })).toBeInTheDocument();
    expect(within(panel()).queryByRole('button', { name: 'Strains' })).not.toBeInTheDocument();
  });

  it('shows only the contributions inside the chosen session', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={seriesConceptGraphFixture} />);

    await user.click(star('The Assistant'));
    expect(within(panel()).getByRole('button', { name: 'Requires' })).toBeInTheDocument();
    expect(within(panel()).getByRole('button', { name: 'Meets' })).toBeInTheDocument();

    await user.selectOptions(screen.getByRole('combobox', { name: /show/i }), 'Session 2');
    expect(within(panel()).queryByRole('button', { name: 'Requires' })).not.toBeInTheDocument();
    expect(within(panel()).getByRole('button', { name: 'Meets' })).toBeInTheDocument();

    await user.selectOptions(screen.getByRole('combobox', { name: /show/i }), 'Full series');
    expect(within(panel()).getByRole('button', { name: 'Requires' })).toBeInTheDocument();
  });
});

describe('the contribution panel', () => {
  it('says a summary-only contribution has no quote, and still offers its origin prompt and concepts', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={graph} />);

    await user.click(screen.getByRole('button', { name: /^Strains, summary only/ }));
    const p = panel();
    expect(within(p).getByText('Summary-only contribution · joins 2')).toBeInTheDocument();
    expect(within(p).getByText(/There is no direct quote/)).toBeInTheDocument();
    expect(within(p).getByRole('button', { name: 'Where does it break?' })).toBeInTheDocument();
    expect(within(p).getByRole('button', { name: 'Autonomy' })).toBeInTheDocument();
    expect(within(p).getByRole('button', { name: 'Oversight' })).toBeInTheDocument();
  });

  it('leaves out the origin section for a quoted contribution with no origin', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={graph} />);

    await user.click(screen.getByRole('button', { name: /^Needs, quote/ }));
    const p = panel();
    expect(within(p).getByText('Contribution with a quote · joins 3')).toBeInTheDocument();
    expect(within(p).getByText('Somebody has to be able to say no.')).toBeInTheDocument();
    expect(within(p).queryByText('Origin prompt')).not.toBeInTheDocument();
  });

  it('closes back to the explainer', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={graph} />);

    await user.click(screen.getByRole('button', { name: /^Needs, quote/ }));
    await user.click(within(panel()).getByRole('button', { name: 'Close contribution' }));
    expect(within(panel()).getByText('Reading the sky')).toBeInTheDocument();
  });
});

describe('the origin prompt panel', () => {
  const only = (prompt: { id: string; text: string }, rest: Partial<ConceptGraphPayload>): ConceptGraphPayload => ({
    originPrompts: [prompt],
    concepts: [],
    contributions: [],
    ...rest,
  });

  it('lists the contributions that came out of a prompt that produced no concept, each opening its own panel', async () => {
    const user = userEvent.setup();
    render(
      <ConceptGraphView
        payload={only(graph.originPrompts[1], {
          concepts: graph.concepts,
          contributions: [graph.contributions[0]],
        })}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Origin prompt, led to 0' }));
    expect(within(panel()).getByRole('heading', { name: 'Where does it break?' })).toBeInTheDocument();
    expect(within(panel()).queryByText('Concepts that came out of it')).not.toBeInTheDocument();
    expect(within(panel()).getByText('Contributions that came out of it')).toBeInTheDocument();

    await user.click(within(panel()).getByRole('button', { name: 'Strains' }));
    expect(within(panel()).getByText('Summary-only contribution · joins 2')).toBeInTheDocument();
  });

  it('shows neither list for a prompt that led nowhere', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={only(graph.originPrompts[2], { concepts: graph.concepts })} />);

    await user.click(screen.getByRole('button', { name: 'Origin prompt, led to 0' }));
    expect(within(panel()).getByRole('heading', { name: 'Anything else?' })).toBeInTheDocument();
    expect(within(panel()).queryByText('Concepts that came out of it')).not.toBeInTheDocument();
    expect(within(panel()).queryByText('Contributions that came out of it')).not.toBeInTheDocument();
    expect(within(panel()).getByRole('button', { name: 'Close prompt' })).toBeInTheDocument();
  });
});

describe('the hover card', () => {
  it('describes a summary-only contribution by its relation and the concepts it joins', () => {
    render(<ConceptGraphView payload={graph} />);

    fireEvent.focus(screen.getByRole('button', { name: /^Strains, summary only/ }));
    expect(screen.getByText('Summary only · joins 2')).toBeInTheDocument();
    expect(screen.getByText('Autonomy, Oversight')).toBeInTheDocument();
  });

  it('describes a quoted contribution as a quote', () => {
    render(<ConceptGraphView payload={graph} />);

    fireEvent.focus(screen.getByRole('button', { name: /^Needs, quote/ }));
    expect(screen.getByText('Quote · joins 3')).toBeInTheDocument();
  });

  it('describes an origin prompt by how many concepts it led to, naming its session on a series', () => {
    const { unmount } = render(<ConceptGraphView payload={graph} />);
    fireEvent.focus(screen.getAllByRole('button', { name: /^Origin prompt, led to 1/ })[0]);
    expect(screen.getByText('Led to 1 concept')).toBeInTheDocument();
    expect(screen.getByText('Select to read the prompt.')).toBeInTheDocument();
    unmount();

    render(<ConceptGraphView payload={seriesConceptGraphFixture} />);
    fireEvent.focus(screen.getAllByRole('button', { name: /^Origin prompt, session 1, led to 1/ })[0]);
    expect(screen.getByText('Origin prompt · Session 1')).toBeInTheDocument();
  });

  it('says "1 contribution touches" for a concept with one', () => {
    render(<ConceptGraphView payload={graph} />);

    fireEvent.focus(star('Recourse'));
    expect(screen.getByText(/^1 contribution touches this concept/)).toBeInTheDocument();
  });
});

describe('Orbit labels on a crowded graph', () => {
  it('thins labels, but a star brings its own back when it is focused', () => {
    const { container } = render(<ConceptGraphView payload={denseConceptGraphFixture} />);

    const stars = () => [...container.querySelectorAll('[data-concept-id]')];
    fireEvent.click(star(denseConceptGraphFixture.concepts[0].label));
    fireEvent.click(within(panel()).getByRole('button', { name: 'Center the sky here' }));

    const thinned = stars().find((g) => !g.querySelector('text'));
    expect(thinned).toBeDefined();
    fireEvent.focus(thinned!);
    expect(thinned!.querySelector('text')).toBeInTheDocument();
  }, 20000);
});

describe('List', () => {
  beforeEach(() => mockMedia({ narrow: true }));

  it('says there is nothing to list when the chosen session has no concept yet', async () => {
    const user = userEvent.setup();
    const thirdId = seriesConceptGraphFixture.concepts[4].provenance!.conversationId;
    const inLaterSession = (n: { provenance?: { conversationId?: string } }) => n.provenance?.conversationId === thirdId;
    const dropped = new Set(seriesConceptGraphFixture.concepts.filter(inLaterSession).map((c) => c.id));
    render(
      <ConceptGraphView
        payload={{
          ...seriesConceptGraphFixture,
          concepts: seriesConceptGraphFixture.concepts.filter((c) => !dropped.has(c.id)),
          contributions: seriesConceptGraphFixture.contributions
            .filter((k) => !inLaterSession(k))
            .map((k) => ({ ...k, concepts: k.concepts.filter((id) => !dropped.has(id)) })),
        }}
      />,
    );

    await user.selectOptions(screen.getByRole('combobox', { name: /show/i }), 'Session 3');
    expect(screen.getByText('Nothing here yet.')).toBeInTheDocument();
    expect(document.querySelector('ol')).not.toBeInTheDocument();
  });

  it('uses the singular for one connection and one contribution, and omits the prompts heading when there are none', () => {
    const payload: ConceptGraphPayload = {
      originPrompts: [],
      concepts: [
        { id: 'a', label: 'Alpha' },
        { id: 'b', label: 'Beta' },
      ],
      contributions: [{ id: 'k', kind: 'meets', concepts: ['a', 'b'] }],
    };
    render(<ConceptGraphView payload={payload} />);

    const items = within(document.querySelector('ol') as HTMLElement).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('1 connection · 1 contribution');
    expect(screen.queryByRole('heading', { name: 'Origin prompts' })).not.toBeInTheDocument();
  });

  it('marks the selected prompt as pressed and opens it in the panel', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={graph} />);

    const entry = screen.getByRole('button', { name: LONG_PROMPT });
    expect(entry).toHaveAttribute('aria-pressed', 'false');
    await user.click(entry);
    expect(screen.getByRole('button', { name: LONG_PROMPT, pressed: true })).toBeInTheDocument();
    expect(within(panel()).getByRole('heading', { name: LONG_PROMPT })).toBeInTheDocument();
  });
});

describe('folded concepts', () => {
  const folded = foldedConceptGraphFixture;
  const chip = (name: string) => within(panel()).getByRole('button', { name });

  it('turns "Also encompasses" into chips that open a subview with Back', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={folded} />);
    await user.click(star('Trust'));
    expect(within(panel()).getByText('Also encompasses')).toBeInTheDocument();

    await user.click(chip('Reliability'));
    expect(within(panel()).getByRole('heading', { name: 'Reliability, part of Trust' })).toBeInTheDocument();
    expect(within(panel()).getByText(/same thing, the same way/)).toBeInTheDocument();
    expect(within(panel()).getByRole('img', { name: /Session 1, Session 2/ })).toBeInTheDocument();
    // That member's statements: s-k2 (a quote) and s-k5, not the survivor's other contributions.
    expect(within(panel()).getByText(/relying on it without trust/)).toBeInTheDocument();
    expect(within(panel()).getByText(/wondering whether skepticism/)).toBeInTheDocument();
    expect(within(panel()).queryByText(/Once checking it became a habit/)).not.toBeInTheDocument();

    await user.click(within(panel()).getByRole('button', { name: 'Back to Trust' }));
    expect(within(panel()).getByRole('heading', { name: 'Trust' })).toBeInTheDocument();
  });

  it("lights only the open member's statements on the sky, and Escape clears everything", async () => {
    const user = userEvent.setup();
    const { container } = render(<ConceptGraphView payload={folded} />);
    await user.click(star('Trust'));
    await user.click(chip('Dependability'));
    // Dependability's only statement is s-k7, summary only: it stays, so the panel says so.
    expect(within(panel()).getByText(/Summary only/)).toBeInTheDocument();
    const lines = [...container.querySelectorAll('svg g.cg-node line.cg-fade')];
    const opacities = lines.map((l) => Number(l.getAttribute('opacity')));
    expect(Math.max(...opacities)).toBe(1);
    expect(opacities.filter((o) => o === 1)).toHaveLength(1);

    await user.keyboard('{Escape}');
    expect(within(panel()).getByRole('heading', { name: /Concepts are stars/ })).toBeInTheDocument();
  });

  it('marks the members that came up in the filtered session', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={folded} />);
    await user.selectOptions(screen.getByRole('combobox', { name: /Show/ }), '2');
    await user.click(star('Trust'));
    expect(chip('Dependability, came up in Session 3')).toBeInTheDocument();
    expect(chip('Reliability')).not.toHaveAttribute('data-in-session');
  });

  it('keeps v1-v6 "Also encompasses" as plain text, and mixes records with bare labels', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ConceptGraphView payload={seriesConceptGraphFixture} />);
    await user.click(star('Trust'));
    expect(within(panel()).getByText('Also encompasses Reliability')).toBeInTheDocument();
    expect(within(panel()).queryByRole('button', { name: 'Reliability' })).not.toBeInTheDocument();
    expect(star('Trust')).toHaveAccessibleName(/also encompasses 1$/);

    // A label with no record next to one with a record.
    const mixed = {
      ...folded,
      concepts: folded.concepts.map((c) => (c.id === 's-c-trust' ? { ...c, foldedFrom: ['Reliability', 'Faith'] } : c)),
    };
    rerender(<ConceptGraphView payload={mixed} />);
    expect(chip('Reliability')).toBeInTheDocument();
    expect(within(panel()).getByText('Faith').tagName).toBe('SPAN');
  });

  it('draws a satellite on a star with folds, and says so in its label', () => {
    const { container } = render(<ConceptGraphView payload={folded} />);
    expect(star('Trust')).toHaveAccessibleName('Trust, concept, 3 connections, also encompasses 2');
    expect(star('Blame')).not.toHaveAccessibleName(/encompasses/);
    expect(container.querySelectorAll('[data-fold-marker]')).toHaveLength(3);
    expect(container.querySelector('[data-fold-marker="10"]')).toBeInTheDocument();
  });

  it('searches surface and folded labels: a folded hit selects the survivor and opens the member', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={folded} />);
    const box = screen.getByRole('combobox', { name: 'Search concepts' });
    await user.type(box, 'reliab');
    const option = screen.getByRole('option', { name: /Reliability/ });
    expect(option).toHaveTextContent('part of Trust');
    await user.click(option);
    expect(within(panel()).getByRole('heading', { name: 'Reliability, part of Trust' })).toBeInTheDocument();
    expect(star('Trust')).toHaveAttribute('aria-pressed', 'true');
    // And the star is expanded round its children (phase 2).
    expect(screen.getByRole('button', { name: 'Reliability, part of Trust' })).toBeInTheDocument();

    await user.type(box, 'skept{ArrowDown}{Enter}');
    expect(within(panel()).getByRole('heading', { name: 'Skepticism' })).toBeInTheDocument();
  });

  it('closes the search list on Escape without clearing the selection', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={folded} />);
    await user.click(star('Trust'));
    await user.type(screen.getByRole('combobox', { name: 'Search concepts' }), 'ski');
    await user.keyboard('{Escape}');
    expect(star('Trust')).toHaveAttribute('aria-pressed', 'true');
  });

  it('nests folded members under each concept in the list, open on wide screens', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={folded} />);
    await user.click(screen.getByRole('button', { name: 'List' }));
    const toggle = screen.getByRole('button', { name: /Also encompasses 2/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await user.click(screen.getByRole('button', { name: 'Dependability' }));
    expect(within(panel()).getByRole('heading', { name: 'Dependability, part of Trust' })).toBeInTheDocument();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Reliability' })).not.toBeInTheDocument();
    // A label-only concept stays plain text in the list.
    expect(screen.getByText('Also encompasses Routine')).toBeInTheDocument();
  });

  it('starts the list collapsed on a phone', () => {
    mockMedia({ narrow: true });
    render(<ConceptGraphView payload={folded} />);
    expect(screen.getByRole('button', { name: /Also encompasses 2/ })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: /Also encompasses 10/ })).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows inside: a ring of at most eight children, the rest counted, and toggles off', async () => {
    const user = userEvent.setup();
    const { container } = render(<ConceptGraphView payload={folded} />);
    await user.click(star('Skepticism'));
    expect(container.querySelector('[data-fold-ring]')).not.toBeInTheDocument();
    const show = within(panel()).getByRole('button', { name: 'Show inside' });
    await user.click(show);
    expect(container.querySelectorAll('[data-folded-id]')).toHaveLength(8);
    expect(container.querySelector('[data-fold-ring]')).toHaveTextContent('+2 in panel');
    // The panel still reaches all ten.
    expect(within(panel()).getAllByRole('button', { name: /^(Doubt|Cynicism|Wariness|Scrutiny)$/ }).length).toBeGreaterThan(
      0,
    );

    // A child opens the same subview.
    const child = container.querySelector('[data-folded-id="f-doubt"]') as Element;
    await user.click(child);
    expect(within(panel()).getByRole('heading', { name: 'Doubt, part of Skepticism' })).toBeInTheDocument();

    await user.click(within(panel()).getByRole('button', { name: 'Back to Skepticism' }));
    await user.click(within(panel()).getByRole('button', { name: 'Hide inside' }));
    expect(container.querySelector('[data-fold-ring]')).not.toBeInTheDocument();
  });

  it('offers no "Show inside" on a star without records, or in the list', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={folded} />);
    await user.click(star('Habit'));
    expect(within(panel()).queryByRole('button', { name: 'Show inside' })).not.toBeInTheDocument();
    await user.click(star('Trust'));
    await user.click(screen.getByRole('button', { name: 'List' }));
    expect(within(panel()).queryByRole('button', { name: 'Show inside' })).not.toBeInTheDocument();
  });

  it('jumps rather than animates under reduced motion', async () => {
    const user = userEvent.setup();
    const css = document.createElement('div');
    render(<ConceptGraphView payload={folded} />, { container: document.body.appendChild(css) });
    const style = [...document.querySelectorAll('style[data-concept-sky-view]')].map((s) => s.innerHTML).join('');
    expect(style).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.concept-sky \.cg-bloom \{ animation: none; \}/);
    await user.click(star('Trust'));
  });

  it('gives the reading panel a quiet themed focus ring rather than the browser default', () => {
    render(<ConceptGraphView payload={folded} />);
    const style = [...document.querySelectorAll('style[data-concept-sky-view]')].map((s) => s.innerHTML).join('');
    expect(style).toMatch(/\.concept-sky aside:focus-visible \{ outline: 1px dashed var\(--cg-focus-ring\)/);
  });

  it('never renders a message id or a pseudonym, even if a record or contribution carries one', async () => {
    const user = userEvent.setup();
    const tainted = {
      ...folded,
      foldedConcepts: folded.foldedConcepts!.map((f) => ({
        ...f,
        messageId: 'msg-LEAK-1',
        pseudonym: 'Pseudonym LEAK',
        provenance: { messageId: 'msg-LEAK-2', pseudonym: 'Pseudonym LEAK 2', conversationId: 'x' },
      })),
      contributions: folded.contributions.map((k) => ({
        ...k,
        provenance: { ...k.provenance, messageId: 'msg-LEAK-3', pseudonym: 'Pseudonym LEAK 3' },
      })),
    } as unknown as typeof folded;
    const { container } = render(<ConceptGraphView payload={tainted} />);
    await user.click(star('Trust'));
    await user.click(chip('Reliability'));
    await user.click(within(panel()).getByRole('button', { name: 'Back to Trust' }));
    await user.click(within(panel()).getByRole('button', { name: 'Show inside' }));
    await user.click(screen.getByRole('button', { name: 'List' }));
    expect(container.innerHTML).not.toMatch(/LEAK/);
  });
});
