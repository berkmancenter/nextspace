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
  seriesConceptGraphFixture,
} from '../../content/conceptGraphFixture';
import { ConceptGraphView } from '../../components/artifacts/ConceptGraphView';
import type { ConceptGraphPayload } from '../../types.internal';

/** Series readers never see the word 'fold': it is the backend's word for it, not theirs. */
export function visibleStrings(root: ParentNode = document.body): string[] {
  const out: string[] = [];
  const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n.textContent ?? '');
  root.querySelectorAll('*').forEach((el) => {
    for (const attr of ['aria-label', 'title', 'placeholder', 'alt', 'aria-description']) {
      const v = el.getAttribute(attr);
      if (v) out.push(v);
    }
  });
  return out;
}
export const expectNoFold = (root?: ParentNode) => expect(visibleStrings(root).filter((s) => /fold/i.test(s))).toEqual([]);

/** Every string value in a payload is something a reader can end up looking at. */
function payloadStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => payloadStrings(v, out));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => payloadStrings(v, out));
  return out;
}

function mockMedia(_wide: boolean) {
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
beforeEach(() => mockMedia(true));
afterEach(() => {
  delete (window as { matchMedia?: unknown }).matchMedia;
});

const FIXTURES: [string, ConceptGraphPayload][] = [
  ['series', seriesConceptGraphFixture],
  ['grouped detail', foldedConceptGraphFixture],
  ['event series', eventSeriesConceptGraphFixture],
];

describe('the word "fold" never reaches a series reader', () => {
  it.each(FIXTURES)('is not in any string of the %s fixture', (_name, payload) => {
    expect(payloadStrings(payload).filter((s) => /fold/i.test(s))).toEqual([]);
  });

  it.each(FIXTURES)('is not in the %s sky, its list or its panels', async (_name, payload) => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={payload} />);
    expectNoFold();
    // A star with members: the panel, its chips, the chip subview, and the ring.
    const stars = screen.getAllByRole('button', { name: /, concept,.*also encompasses/ });
    await user.click(stars[0]);
    expectNoFold();
    const panel = screen.getByRole('complementary', { name: 'Reading panel' });
    const chip = within(panel)
      .queryAllByRole('button')
      .find(
        (b) =>
          !/Show inside|Hide inside|Close|Orbit|Clear/i.test(b.textContent ?? '') &&
          b.closest('[class]') &&
          b.getAttribute('type') === 'button' &&
          b.textContent &&
          b.textContent.length < 40,
      );
    if (chip) {
      await user.click(chip);
      expectNoFold();
    }
    const inside = screen.queryByRole('button', { name: 'Show inside' });
    if (inside) {
      await user.click(inside);
      expectNoFold();
    }
  });

  it.each(FIXTURES)('is not in the %s list, with every group open', async (_name, payload) => {
    mockMedia(false);
    render(<ConceptGraphView payload={payload} />);
    await userEvent.setup().click(screen.getByText('List'));
    expectNoFold();
  });

  it('is not in a search hit, which reads "X, part of Y"', async () => {
    const user = userEvent.setup();
    render(<ConceptGraphView payload={foldedConceptGraphFixture} />);
    await user.type(screen.getByRole('combobox', { name: /search/i }), 'reliab');
    expect(screen.getByRole('option', { name: /Reliability/ })).toHaveTextContent('part of Trust');
    expectNoFold();
  });
});
