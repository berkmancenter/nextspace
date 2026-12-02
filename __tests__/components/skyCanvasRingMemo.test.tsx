jest.mock('../../utils/analytics', () => ({
  trackEvent: jest.fn(),
  trackConversationEvent: jest.fn(),
  deleteCustomDimension: jest.fn(),
}));
jest.mock('../../utils/conceptFolds', () => {
  const actual = jest.requireActual('../../utils/conceptFolds');
  return { ...actual, layoutRingLabels: jest.fn(actual.layoutRingLabels) };
});

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { foldedConceptGraphFixture } from '../../content/conceptGraphFixture';
import { ConceptGraphView } from '../../components/artifacts/ConceptGraphView';
import { layoutRingLabels } from '../../utils/conceptFolds';

beforeEach(() => {
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    addListener: jest.fn(),
    removeListener: jest.fn(),
    dispatchEvent: jest.fn(),
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  delete (window as { matchMedia?: unknown }).matchMedia;
});

const star = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label}, concept`) });

describe('the open ring of a star', () => {
  it('does not lay its labels out again when an unrelated star is hovered', async () => {
    const user = userEvent.setup();
    const { container } = render(<ConceptGraphView payload={foldedConceptGraphFixture} />);
    await user.click(star('Trust'));
    await user.click(
      within(screen.getByRole('complementary', { name: 'Reading panel' })).getByRole('button', { name: 'Show inside' }),
    );
    expect(container.querySelector('[data-fold-ring]')).toBeInTheDocument();
    const before = (layoutRingLabels as jest.Mock).mock.calls.length;
    expect(before).toBeGreaterThan(0);
    await user.hover(star('Habit'));
    await user.unhover(star('Habit'));
    expect((layoutRingLabels as jest.Mock).mock.calls.length).toBe(before);
  });

  it('does lay them out again when one of its own children is hovered, to show its whole label', async () => {
    const user = userEvent.setup();
    const { container } = render(<ConceptGraphView payload={foldedConceptGraphFixture} />);
    await user.click(star('Trust'));
    await user.click(
      within(screen.getByRole('complementary', { name: 'Reading panel' })).getByRole('button', { name: 'Show inside' }),
    );
    const before = (layoutRingLabels as jest.Mock).mock.calls.length;
    await user.hover(container.querySelector('[data-folded-id]') as Element);
    expect((layoutRingLabels as jest.Mock).mock.calls.length).toBeGreaterThan(before);
  });
});
