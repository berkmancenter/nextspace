jest.mock('../../utils', () => ({
  fetchArtifact: jest.fn(),
  generateConceptGraph: jest.fn(),
}));
jest.mock('../../utils/analytics', () => ({
  trackEvent: jest.fn(),
  trackConversationEvent: jest.fn(),
  deleteCustomDimension: jest.fn(),
}));

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fetchArtifact } from '../../utils';
import { ArtifactView } from '../../components/artifacts/ArtifactView';
import { hybridEventGraphs, hybridSeriesFixture } from '../../content/hybridSeriesFixture';
import { seriesEvents } from '../../utils/seriesEvents';
import { Artifact } from '../../types.internal';

beforeEach(() => {
  jest.clearAllMocks();
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    addListener: jest.fn(),
    removeListener: jest.fn(),
    dispatchEvent: jest.fn(),
  })) as unknown as typeof window.matchMedia;
  (fetchArtifact as jest.Mock).mockImplementation(async (id: string) => ({
    id,
    currentVersion: { payload: hybridEventGraphs[id] },
  }));
});
afterEach(() => {
  delete (window as { matchMedia?: unknown }).matchMedia;
});

const graph = (scope: 'topic' | 'conversation') =>
  ({
    id: 'series-1',
    type: 'ConceptGraphArtifact',
    scope,
    topic: 't1',
    title: 'The series',
    currentVersionNumber: 2,
    currentVersion: { versionNumber: 2, payload: hybridSeriesFixture },
  }) as unknown as Artifact;

describe('ArtifactView on a series page', () => {
  it('offers the Series / Events toggle on the series graph, and reads event graphs with the series passcode', async () => {
    const user = userEvent.setup();
    const onSeriesNav = jest.fn();
    const { rerender } = render(
      <ArtifactView
        artifact={graph('topic')}
        artifactPasscode="Xk3fA9dQ"
        seriesNav={{ view: 'series' }}
        onSeriesNav={onSeriesNav}
      />,
    );
    expect(await screen.findByRole('button', { name: 'Events' })).toBeInTheDocument();
    // The series' own title and history stay on the page.
    expect(screen.getByRole('heading', { name: 'The series' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Events' }));
    expect(onSeriesNav).toHaveBeenCalledWith({ view: 'events' });

    rerender(
      <ArtifactView
        artifact={graph('topic')}
        artifactPasscode="Xk3fA9dQ"
        seriesNav={{ view: 'events' }}
        onSeriesNav={onSeriesNav}
      />,
    );
    await waitFor(() => expect(fetchArtifact).toHaveBeenCalledTimes(14));
    const first = seriesEvents(hybridSeriesFixture)[0].artifactId;
    expect(fetchArtifact).toHaveBeenCalledWith(first, 'Xk3fA9dQ');
    expect(await screen.findByRole('list', { name: 'Events' })).toBeInTheDocument();
  });

  it('shows a conversation graph, or a series page without navigation, as the plain sky', async () => {
    const { unmount } = render(
      <ArtifactView artifact={graph('conversation')} seriesNav={{ view: 'series' }} onSeriesNav={jest.fn()} />,
    );
    expect(await screen.findByRole('button', { name: /^Craft, concept/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Events' })).not.toBeInTheDocument();
    unmount();
    render(<ArtifactView artifact={graph('topic')} />);
    expect(await screen.findByRole('button', { name: /^Craft, concept/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Events' })).not.toBeInTheDocument();
  });

  it('shows a series graph with no sessions (an older version) as the plain sky', async () => {
    const old = graph('topic');
    old.currentVersion = {
      versionNumber: 2,
      payload: { ...hybridSeriesFixture, sessions: [] },
    } as unknown as Artifact['currentVersion'];
    render(<ArtifactView artifact={old} seriesNav={{ view: 'series' }} onSeriesNav={jest.fn()} />);
    expect(await screen.findByRole('button', { name: /^Craft, concept/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Events' })).not.toBeInTheDocument();
  });
});
