/** jsdom has no `window.matchMedia`. Call this before rendering, and `clearMatchMedia` after the test. */
export function mockMatchMedia(matches: (query: string) => boolean) {
  window.matchMedia = jest.fn((query: string) => ({
    matches: matches(query),
    media: query,
    onchange: null,
    addListener: jest.fn(),
    removeListener: jest.fn(),
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    dispatchEvent: jest.fn(),
  })) as unknown as typeof window.matchMedia;
}

export function clearMatchMedia() {
  delete (window as { matchMedia?: unknown }).matchMedia;
}
