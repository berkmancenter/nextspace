jest.mock('../../utils/analytics', () => ({
  trackEvent: jest.fn(),
  trackConversationEvent: jest.fn(),
  deleteCustomDimension: jest.fn(),
}));

import { render } from '@testing-library/react';
import { foldedConceptGraphFixture } from '../../content/conceptGraphFixture';
import { ConceptGraphView } from '../../components/artifacts/ConceptGraphView';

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

const lineOpacities = (container: HTMLElement) =>
  [...container.querySelectorAll('g.cg-node > line.cg-fade')].map((l) => Number(l.getAttribute('opacity')));

describe('a deep link that highlights concepts with nothing hovered or selected', () => {
  it('lights the connecting statements of those concepts, not only the stars', () => {
    const everyConcept = new Set((foldedConceptGraphFixture.concepts ?? []).map((c) => c.id));
    const { container } = render(<ConceptGraphView payload={foldedConceptGraphFixture} highlightIds={everyConcept} />);
    const opacities = lineOpacities(container);
    expect(opacities.length).toBeGreaterThan(0);
    expect(opacities.every((o) => o === 1)).toBe(true);
  });

  it('keeps lines at rest opacity when nothing is highlighted', () => {
    const { container } = render(<ConceptGraphView payload={foldedConceptGraphFixture} />);
    expect(new Set(lineOpacities(container)).size).toBe(1);
    expect(lineOpacities(container)[0]).toBeLessThan(1);
  });
});
