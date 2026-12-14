import { act, renderHook, waitFor } from '@testing-library/react';
import { useTranscriptChunks, UseTranscriptChunksParams } from '../../hooks/useTranscriptChunks';
import { RetrieveData } from '../../utils';

jest.mock('../../utils', () => ({
  RetrieveData: jest.fn(),
  Api: { get: jest.fn(() => ({ getAccessToken: jest.fn(() => 'token') })) },
}));

const chunk = (id: string, minute: number, text: string) => ({
  id,
  channels: ['transcript'],
  createdAt: `2025-10-17T12:0${minute}:00Z`,
  body: { text },
});

const history = [chunk('m1', 1, 'Hello world'), chunk('m2', 2, 'Second message')];

const makeSocket = () => ({
  emit: jest.fn(),
  on: jest.fn(),
  off: jest.fn(),
  onAny: jest.fn(),
  offAny: jest.fn(),
  connected: true,
});

type MockSocket = ReturnType<typeof makeSocket>;

const handlerFor = (socket: MockSocket, event: string) => socket.on.mock.calls.find((call) => call[0] === event)?.[1];

const respondWith = (messages: () => Promise<unknown>) =>
  (RetrieveData as jest.Mock).mockImplementation((url: string) =>
    url.startsWith('messages/') ? messages() : Promise.resolve({ transcript: { status: 'active' } }),
  );

describe('useTranscriptChunks', () => {
  let socket: MockSocket;
  const params = (overrides: Partial<UseTranscriptChunksParams> = {}): UseTranscriptChunksParams => ({
    socket: socket as any,
    conversationId: 'conversation-1',
    transcriptPasscode: 'passcode',
    ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    socket = makeSocket();
    respondWith(() => Promise.resolve(history));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('loads the transcript history with the passcode', async () => {
    const { result } = renderHook(() => useTranscriptChunks(params()));

    await waitFor(() => expect(result.current.historyLoaded).toBe(true));

    expect(RetrieveData).toHaveBeenCalledWith('messages/conversation-1?channel=transcript,passcode', 'token');
    expect(result.current.chunks.map(({ id }) => id)).toEqual(['m1', 'm2']);
    expect(result.current.transcriptActive).toBe(true);
  });

  it('reports nothing loaded until the first load finishes', async () => {
    let finishLoading: (messages: unknown[]) => void = () => {};
    respondWith(() => new Promise((resolve) => (finishLoading = resolve)));
    const { result } = renderHook(() => useTranscriptChunks(params()));
    await waitFor(() => expect(RetrieveData).toHaveBeenCalledWith(expect.stringMatching(/^messages\//), 'token'));

    expect(result.current.historyLoaded).toBe(false);

    await act(async () => finishLoading([]));

    expect(result.current.historyLoaded).toBe(true);
    expect(result.current.chunks).toEqual([]);
  });

  it('keeps chunks that arrive while the history is loading', async () => {
    let finishLoading: (messages: unknown[]) => void = () => {};
    respondWith(() => new Promise((resolve) => (finishLoading = resolve)));
    const { result } = renderHook(() => useTranscriptChunks(params()));
    await waitFor(() => expect(handlerFor(socket, 'message:new')).toBeDefined());

    act(() => handlerFor(socket, 'message:new')(chunk('m3', 3, 'Live chunk')));
    await act(async () => finishLoading(history));

    expect(result.current.chunks.map(({ id }) => id)).toEqual(['m1', 'm2', 'm3']);
  });

  it.each([
    ['refuses the passcode', () => Promise.resolve({ error: true, message: { message: 'Incorrect passcode' } })],
    ['throws', () => Promise.reject(new Error('Network down'))],
  ])('never reports the history loaded when the first load %s', async (_outcome, failedLoad) => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    respondWith(failedLoad);
    const { result } = renderHook(() => useTranscriptChunks(params()));
    await waitFor(() => expect(RetrieveData).toHaveBeenCalledWith(expect.stringMatching(/^messages\//), 'token'));

    act(() => handlerFor(socket, 'message:new')(chunk('m3', 3, 'New')));

    expect(result.current.historyLoaded).toBe(false);
  });

  it('passes a refused load on to the page', async () => {
    const setErrorMessage = jest.fn();
    respondWith(() => Promise.resolve({ error: true, message: { message: 'Incorrect passcode' } }));
    renderHook(() => useTranscriptChunks(params({ setErrorMessage })));

    await waitFor(() => expect(setErrorMessage).toHaveBeenCalledWith('Incorrect passcode'));
  });

  it('adds live chunks in spoken order and ignores other channels', async () => {
    const { result } = renderHook(() => useTranscriptChunks(params()));
    await waitFor(() => expect(result.current.historyLoaded).toBe(true));

    act(() => {
      handlerFor(socket, 'message:new')({ ...chunk('c1', 3, 'Chat'), channels: ['chat'] });
      handlerFor(socket, 'message:new')(chunk('m0', 0, 'Earlier'));
    });

    expect(result.current.chunks.map(({ id }) => id)).toEqual(['m0', 'm1', 'm2']);
  });

  it('reloads the history after a reconnect, and the server list wins', async () => {
    const { result, rerender } = renderHook((props: UseTranscriptChunksParams) => useTranscriptChunks(props), {
      initialProps: params(),
    });
    await waitFor(() => expect(result.current.chunks).toHaveLength(2));

    respondWith(() => Promise.resolve([history[1]]));
    rerender(params({ lastReconnectTime: Date.now() }));

    await waitFor(() => expect(result.current.chunks.map(({ id }) => id)).toEqual(['m2']));
  });

  it('empties the list when the transcript is deleted and follows its status otherwise', async () => {
    const { result } = renderHook(() => useTranscriptChunks(params()));
    await waitFor(() => expect(result.current.chunks).toHaveLength(2));

    act(() => handlerFor(socket, 'transcript:status')({ status: 'paused' }));
    expect(result.current.transcriptActive).toBe(false);

    act(() => handlerFor(socket, 'transcript:status')({ status: 'deleted' }));
    expect(result.current.chunks).toEqual([]);
  });

  it('does not print the passcode or what was said to the console', async () => {
    renderHook(() => useTranscriptChunks(params()));

    act(() => {
      handlerFor(socket, 'message:new')({ id: 'chunk-9', channels: ['transcript'], body: 'spoken words' });
    });

    expect(JSON.stringify((console.log as jest.Mock).mock.calls)).not.toMatch(/passcode|spoken words/);
  });

  it('joins the transcript channel now and on every reconnect', () => {
    (RetrieveData as jest.Mock).mockReturnValue(new Promise(() => {}));
    renderHook(() => useTranscriptChunks(params()));
    const join = { conversationId: 'conversation-1', token: 'token', channel: { name: 'transcript', passcode: 'passcode' } };

    expect(socket.emit).toHaveBeenCalledWith('channel:join', join);

    socket.emit.mockClear();
    handlerFor(socket, 'connect')();
    expect(socket.emit).toHaveBeenCalledWith('channel:join', join);
  });

  it('listens only to the events it handles, not to every socket event', () => {
    (RetrieveData as jest.Mock).mockReturnValue(new Promise(() => {}));

    renderHook(() => useTranscriptChunks(params()));

    expect(socket.onAny).not.toHaveBeenCalled();
  });

  it('stays off the socket without one, and leaves it on unmount', () => {
    (RetrieveData as jest.Mock).mockReturnValue(new Promise(() => {}));
    renderHook(() => useTranscriptChunks(params({ socket: null })));
    expect(socket.on).not.toHaveBeenCalled();

    const { unmount } = renderHook(() => useTranscriptChunks(params()));
    unmount();

    expect(socket.off).toHaveBeenCalledWith('message:new', handlerFor(socket, 'message:new'));
    expect(socket.off).toHaveBeenCalledWith('transcript:status', handlerFor(socket, 'transcript:status'));
    expect(socket.off).toHaveBeenCalledWith('unpack:count', handlerFor(socket, 'unpack:count'));
    expect(socket.off).toHaveBeenCalledWith('connect', handlerFor(socket, 'connect'));
  });

  it('keeps the latest count of people who asked about each chunk, and forgets them with the transcript', () => {
    (RetrieveData as jest.Mock).mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useTranscriptChunks(params()));
    expect(result.current.askCounts).toEqual({});

    act(() => handlerFor(socket, 'unpack:count')({ chunkId: 'm1', count: 1 }));
    act(() => handlerFor(socket, 'unpack:count')({ chunkId: 'm2', count: 3 }));
    act(() => handlerFor(socket, 'unpack:count')({ chunkId: 'm1', count: 2 }));
    expect(result.current.askCounts).toEqual({ m1: 2, m2: 3 });

    act(() => handlerFor(socket, 'transcript:status')({ status: 'deleted' }));
    expect(result.current.askCounts).toEqual({});
  });

  it('keeps the higher count when an older one arrives late', () => {
    (RetrieveData as jest.Mock).mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useTranscriptChunks(params()));

    act(() => handlerFor(socket, 'unpack:count')({ chunkId: 'm1', count: 3 }));
    act(() => handlerFor(socket, 'unpack:count')({ chunkId: 'm1', count: 2 }));

    expect(result.current.askCounts).toEqual({ m1: 3 });
  });

  it('tells listeners before each change to the list', async () => {
    const events: string[] = [];
    const { result } = renderHook(() => useTranscriptChunks(params()));
    const stopListening = result.current.listen((event) => events.push(event.type));
    await waitFor(() => expect(result.current.historyLoaded).toBe(true));

    act(() => handlerFor(socket, 'message:new')(chunk('m3', 3, 'New')));
    stopListening();
    act(() => handlerFor(socket, 'message:new')(chunk('m4', 4, 'Unheard')));

    expect(events).toEqual(['historyLoaded', 'liveChunk']);
  });
});
