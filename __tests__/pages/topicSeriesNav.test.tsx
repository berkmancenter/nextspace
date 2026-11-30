const mockPush = jest.fn();
let mockQuery: Record<string, string> = {};
jest.mock('next/router', () => ({
  useRouter: () => ({
    isReady: true,
    query: mockQuery,
    pathname: '/artifacts/topic/[topicId]',
    asPath: '/artifacts/topic/t1?artifactPasscode=Xk3fA9dQ',
    push: mockPush,
    replace: jest.fn(),
  }),
}));
jest.mock('next/head', () => ({ __esModule: true, default: () => null }));
jest.mock('../../hooks/useAnalytics', () => ({ useAnalytics: jest.fn() }));
jest.mock('../../hooks', () => ({ useSessionJoin: () => ({ socket: null }) }));
jest.mock('../../utils', () => ({ CheckAuthHeader: jest.fn() }));

let captured: any;
jest.mock('../../components', () => ({
  ArtifactsBrowser: (props: unknown) => {
    captured = props;
    return <div>browser</div>;
  },
}));

import { render } from '@testing-library/react';
import TopicArtifactsPage from '../../pages/artifacts/topic/[topicId]';

const mount = (query: Record<string, string>) => {
  mockQuery = { topicId: 't1', artifactPasscode: 'Xk3fA9dQ', ...query };
  render(<TopicArtifactsPage authType={'guest' as never} />);
};
beforeEach(() => jest.clearAllMocks());

describe('the series page address', () => {
  it('reads the Series, the Events list, one event and a star from the query', () => {
    mount({});
    expect(captured.seriesNav).toEqual({ view: 'series' });
    mount({ view: 'events' });
    expect(captured.seriesNav).toEqual({ view: 'events' });
    mount({ event: 'conv-1', star: 's1' });
    expect(captured.seriesNav).toEqual({ view: 'events', eventId: 'conv-1', starId: 's1' });
  });

  it('writes a place into the query as a history entry, keeping the passcode and dropping what no longer applies', () => {
    mount({ event: 'conv-1', star: 's1', artifact: 'a1' });
    captured.onSeriesNav({ view: 'events' });
    expect(mockPush).toHaveBeenCalledWith(
      {
        pathname: '/artifacts/topic/[topicId]',
        query: { topicId: 't1', artifactPasscode: 'Xk3fA9dQ', artifact: 'a1', view: 'events' },
      },
      undefined,
      { shallow: true },
    );
    captured.onSeriesNav({ view: 'series' });
    expect(mockPush.mock.calls[1][0].query).toEqual({ topicId: 't1', artifactPasscode: 'Xk3fA9dQ', artifact: 'a1' });
  });

  it('builds shareable addresses for a link to an event or to a star', () => {
    mount({});
    expect(captured.seriesHrefFor({ view: 'series' })).toBe('/artifacts/topic/t1?artifactPasscode=Xk3fA9dQ');
    expect(captured.seriesHrefFor({ view: 'events', eventId: 'conv-1', starId: 's1' })).toBe(
      '/artifacts/topic/t1?artifactPasscode=Xk3fA9dQ&event=conv-1&star=s1',
    );
  });

  it('no longer says "folding" in the empty message', () => {
    mount({});
    expect(captured.emptyMessage).not.toMatch(/fold/i);
  });
});
