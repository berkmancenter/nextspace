jest.mock('../../utils/analytics', () => ({
  trackEvent: jest.fn(),
  trackConversationEvent: jest.fn(),
  deleteCustomDimension: jest.fn(),
}));

import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { foldedConceptGraphFixture } from '../../content/conceptGraphFixture';
import { ConceptGraphView } from '../../components/artifacts/ConceptGraphView';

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

describe('the reading panel', () => {
  it('goes back to the top when a different star is selected, and when a folded member opens', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={foldedConceptGraphFixture} />);
    const el = panel();
    let top = 0;
    Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => (top = v) });
    await user.click(star('Trust'));
    top = 240;
    await user.click(star('Skepticism'));
    expect(top).toBe(0);
    top = 180;
    await user.click(within(el).getByRole('button', { name: 'Doubt' }));
    expect(top).toBe(0);
  });

  it('says plainly, and calmly, when a folded member has no statements of its own', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={foldedConceptGraphFixture} />);
    await user.click(star('Skepticism'));
    await user.click(within(panel()).getByRole('button', { name: 'Wariness' }));
    expect(within(panel()).getByRole('heading', { name: 'Wariness, part of Skepticism' })).toBeInTheDocument();
    const note = within(panel()).getByText(/Nothing was quoted for this one on its own/);
    expect(note).toHaveTextContent('read Skepticism for the surrounding statements');
    expect(within(panel()).queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('Escape', () => {
  it('clears a chip subview and the selection when focus is on the page body', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={foldedConceptGraphFixture} />);
    await user.click(star('Trust'));
    await user.click(within(panel()).getByRole('button', { name: 'Reliability' }));
    expect(within(panel()).getByRole('heading', { name: 'Reliability, part of Trust' })).toBeInTheDocument();
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(within(panel()).getByRole('heading', { name: /Concepts are stars/ })).toBeInTheDocument();
  });

  it('leaves Escape to a text field or an open dialog elsewhere on the page', async () => {
    const user = userEvent.setup();
    render(
      <>
        <input aria-label="Elsewhere" />
        <ConceptGraphView payload={foldedConceptGraphFixture} />
      </>,
    );
    await user.click(star('Trust'));
    await user.click(screen.getByLabelText('Elsewhere'));
    await user.keyboard('{Escape}');
    expect(within(panel()).getByRole('heading', { name: 'Trust' })).toBeInTheDocument();

    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.appendChild(dialog);
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(within(panel()).getByRole('heading', { name: 'Trust' })).toBeInTheDocument();
    dialog.remove();
  });
});

describe('Sky at a narrow width', () => {
  it('starts in List, and switching to Sky offers a way back with a note that labels are small', async () => {
    mockMedia({ narrow: true });
    const user = userEvent.setup();
    render(<ConceptGraphView payload={foldedConceptGraphFixture} />);
    expect(screen.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText(/Labels are small at this width/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Sky' }));
    expect(screen.getByRole('button', { name: 'Sky' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Labels are small at this width/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Switch to the list' }));
    expect(screen.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText(/Labels are small at this width/)).not.toBeInTheDocument();
  });

  it('does not nag on a wide screen', () => {
    render(<ConceptGraphView payload={foldedConceptGraphFixture} />);
    expect(screen.queryByText(/Labels are small at this width/)).not.toBeInTheDocument();
  });

  it('lets the Show menu shrink with its card instead of pushing it wider', () => {
    render(<ConceptGraphView payload={foldedConceptGraphFixture} />);
    const select = screen.getByRole('combobox', { name: /Show/ });
    const label = select.closest('label') as HTMLElement;
    expect(getComputedStyle(select).maxWidth).toBe('100%');
    expect(['0', '0px']).toContain(getComputedStyle(select).minWidth);
    expect(getComputedStyle(label).maxWidth).toBe('100%');
  });
});

describe('the ring labels', () => {
  it('shows the whole label of a child on focus, and stays inside the stage', async () => {
    const user = userEvent.setup();
    const { container } = render(<ConceptGraphView payload={foldedConceptGraphFixture} />);
    await user.click(star('Skepticism'));
    await user.click(within(panel()).getByRole('button', { name: 'Show inside' }));
    const child = container.querySelector('[data-folded-id="f-second-guessing"]') as SVGElement;
    expect(child.querySelector('text')).toHaveTextContent('Second-guessing');
    // A label too long for the ring is cut, then whole on focus.
    const long = 'Whether you can ever really be sure of what a system tells you about itself';
    const { container: c2 } = render(
      <ConceptGraphView
        payload={{
          ...foldedConceptGraphFixture,
          foldedConcepts: foldedConceptGraphFixture.foldedConcepts!.map((f) =>
            f.id === 'f-doubt' ? { ...f, label: long } : f,
          ),
        }}
      />,
    );
    await user.click(within(c2).getAllByRole('button', { name: /^Skepticism, concept/ })[0]);
    await user.click(within(c2).getAllByRole('button', { name: 'Show inside' })[0]);
    const doubt = c2.querySelector('[data-folded-id="f-doubt"]') as SVGElement;
    expect(doubt.querySelector('text')?.textContent?.endsWith('…')).toBe(true);
    await user.hover(doubt);
    expect(doubt.querySelector('text')).toHaveTextContent(long);
    await user.unhover(doubt);
    expect(doubt.querySelector('text')?.textContent?.endsWith('…')).toBe(true);
  });
});

describe('focus around the reading panel', () => {
  it('keeps focus on the panel when a folded member opens and when the reader goes back', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={foldedConceptGraphFixture} />);
    await user.click(star('Trust'));
    const chip = within(panel()).getByRole('button', { name: 'Reliability' });
    chip.focus();
    await user.click(chip);
    expect(panel()).toHaveFocus();
    const back = within(panel())
      .getAllByRole('button')
      .find((b) => /back/i.test(b.textContent ?? '') || /back/i.test(b.getAttribute('aria-label') ?? ''));
    expect(back).toBeDefined();
    await user.click(back!);
    expect(panel()).toHaveFocus();
  });

  it('does not pull focus from a control elsewhere on the page when the folded member changes', async () => {
    const user = userEvent.setup();
    render(
      <>
        <button type="button">Elsewhere</button>
        <ConceptGraphView payload={foldedConceptGraphFixture} />
      </>,
    );
    await user.click(star('Trust'));
    await user.click(within(panel()).getByRole('button', { name: 'Reliability' }));
    screen.getByRole('button', { name: 'Elsewhere' }).focus();
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Elsewhere' })).toHaveFocus();
  });

  it('Escape from the panel clears the selection and the panel carries no stray inline outline', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={foldedConceptGraphFixture} />);
    await user.click(star('Trust'));
    panel().focus();
    await user.keyboard('{Escape}');
    expect(within(panel()).getByRole('heading', { name: /Concepts are stars/ })).toBeInTheDocument();
    expect(panel().style.outline).toBe('');
  });
});
