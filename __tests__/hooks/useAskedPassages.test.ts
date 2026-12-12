import { act, renderHook, waitFor } from '@testing-library/react';
import { useAskedPassages } from '../../hooks/useAskedPassages';
import { RetrieveData } from '../../utils';
import { AskedPassage, PseudonymousMessage, TranscriptFeed, UseAskedPassagesParams } from '../../types.internal';

jest.mock('../../utils', () => ({
  RetrieveData: jest.fn(),
  Api: { get: jest.fn(() => ({ getAccessToken: jest.fn(() => 'token') })) },
}));

const chunk = (id: string, minute: number, text: string): PseudonymousMessage =>
  ({ id, channels: ['transcript'], createdAt: `2025-10-17T13:${minute}:00.000Z`, body: text }) as PseudonymousMessage;

const chunks = [
  chunk('c50', 50, 'These familiar particles also have less familiar generations.'),
  chunk('c51', 51, 'The strong force acts between quarks.'),
  chunk('c53', 53, 'The weak force interacts only with left-handed matter.'),
];

const passage = (id: string, minute: number, count: number, groupChat: AskedPassage['groupChat'] = null) => ({
  chunkId: id,
  createdAt: `2025-10-17T13:${minute}:00.000Z`,
  text: chunks.find((c) => c.id === id)!.body as string,
  count,
  groupChat,
});

const makeSocket = () => ({ on: jest.fn(), off: jest.fn() });
type MockSocket = ReturnType<typeof makeSocket>;
const handlerFor = (socket: MockSocket, event: string) => socket.on.mock.calls.find((call) => call[0] === event)?.[1];

const feed = (overrides: Partial<TranscriptFeed> = {}): TranscriptFeed => ({
  chunks,
  historyLoaded: true,
  transcriptActive: true,
  askCounts: {},
  listen: jest.fn(),
  ...overrides,
});

describe('useAskedPassages', () => {
  let socket: MockSocket;
  let consoleError: jest.SpyInstance | undefined;
  const silenceConsoleError = () => {
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    return consoleError;
  };
  const params = (overrides: Partial<UseAskedPassagesParams> = {}): UseAskedPassagesParams => ({
    socket: socket as any,
    conversationId: 'conversation-1',
    moderatorPasscode: 'mod-pass',
    enabled: true,
    transcript: feed(),
    lastReconnectTime: null,
    ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    socket = makeSocket();
    (RetrieveData as jest.Mock).mockResolvedValue({ passages: [passage('c53', 53, 2), passage('c51', 51, 4, 'posted')] });
  });

  afterEach(() => {
    consoleError?.mockRestore();
    consoleError = undefined;
  });

  it('loads the starting list with the moderator passcode, most asked first', async () => {
    const { result } = renderHook(() => useAskedPassages(params()));

    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('ready'));

    expect(RetrieveData).toHaveBeenCalledWith('unpack/conversation-1/asked-passages?channel=moderator,mod-pass', 'token');
    expect(result.current.passages).toEqual([passage('c51', 51, 4, 'posted'), passage('c53', 53, 2)]);
  });

  it('loads nothing while the Unpacker is off or the passcode is unknown', async () => {
    renderHook(() => useAskedPassages(params({ enabled: false })));
    renderHook(() => useAskedPassages(params({ moderatorPasscode: '' })));

    await act(async () => {});

    expect(RetrieveData).not.toHaveBeenCalled();
  });

  it('reports a failed load, and loads again on retry', async () => {
    silenceConsoleError();
    (RetrieveData as jest.Mock).mockResolvedValueOnce({ error: true, status: 500, message: { message: 'down' } });
    const { result } = renderHook(() => useAskedPassages(params()));
    await waitFor(() => expect(result.current.status).toBe('failed'));

    act(() => {
      result.current.retry();
    });

    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.passages).toHaveLength(2);
  });

  it('raises a listed passage to its live count and moves it up', async () => {
    const { result, rerender } = renderHook((props: UseAskedPassagesParams) => useAskedPassages(props), {
      initialProps: params(),
    });
    await waitFor(() => expect(result.current.status).toBe('ready'));

    rerender(params({ transcript: feed({ askCounts: { c53: 5 } }) }));

    expect(result.current.passages.map(({ chunkId, count }) => ({ chunkId, count }))).toEqual([
      { chunkId: 'c53', count: 5 },
      { chunkId: 'c51', count: 4 },
    ]);
  });

  it('keeps the larger count when a live count is older than the starting list', async () => {
    const { result } = renderHook(() => useAskedPassages(params({ transcript: feed({ askCounts: { c51: 3 } }) })));

    await waitFor(() => expect(result.current.status).toBe('ready'));

    expect(result.current.passages[0]).toMatchObject({ chunkId: 'c51', count: 4 });
  });

  it('adds a chunk once 2 people asked, taking its time and text from the loaded transcript', async () => {
    const { result, rerender } = renderHook((props: UseAskedPassagesParams) => useAskedPassages(props), {
      initialProps: params(),
    });
    await waitFor(() => expect(result.current.status).toBe('ready'));

    rerender(params({ transcript: feed({ askCounts: { c50: 1 } }) }));
    expect(result.current.passages.map(({ chunkId }) => chunkId)).toEqual(['c51', 'c53']);

    rerender(params({ transcript: feed({ askCounts: { c50: 2 } }) }));
    await act(async () => {});
    expect(result.current.passages.map(({ chunkId }) => chunkId)).toEqual(['c51', 'c53', 'c50']);
    expect(result.current.passages[2]).toEqual(passage('c50', 50, 2));
  });

  it('puts the most recent passage first between equal counts', async () => {
    (RetrieveData as jest.Mock).mockResolvedValue({ passages: [passage('c50', 50, 2)] });
    const { result } = renderHook(() => useAskedPassages(params({ transcript: feed({ askCounts: { c53: 2 } }) })));

    await waitFor(() => expect(result.current.status).toBe('ready'));

    expect(result.current.passages.map(({ chunkId }) => chunkId)).toEqual(['c53', 'c50']);
  });

  it('updates the Group Chat tag from unpack:groupPost, including for a passage that joins later', async () => {
    const { result, rerender } = renderHook((props: UseAskedPassagesParams) => useAskedPassages(props), {
      initialProps: params(),
    });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const onGroupPost = handlerFor(socket, 'unpack:groupPost');

    act(() => {
      onGroupPost({ chunkId: 'c51', status: 'hidden' });
      onGroupPost({ chunkId: 'c50', status: 'posted' });
    });
    (RetrieveData as jest.Mock).mockResolvedValue({ passages: [passage('c53', 53, 2), passage('c51', 51, 4, 'hidden')] });
    rerender(params({ transcript: feed({ askCounts: { c50: 3 } }) }));
    await act(async () => {});

    expect(result.current.passages.map(({ chunkId, groupChat }) => ({ chunkId, groupChat }))).toEqual([
      { chunkId: 'c51', groupChat: 'hidden' },
      { chunkId: 'c50', groupChat: 'posted' },
      { chunkId: 'c53', groupChat: null },
    ]);
  });

  it('loads the list again after a reconnect, and the newer list wins', async () => {
    const { result, rerender } = renderHook((props: UseAskedPassagesParams) => useAskedPassages(props), {
      initialProps: params(),
    });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    act(() => handlerFor(socket, 'unpack:groupPost')({ chunkId: 'c51', status: 'hidden' }));
    (RetrieveData as jest.Mock).mockResolvedValue({
      passages: [passage('c51', 51, 6, 'posted'), passage('c50', 50, 2), passage('c53', 53, 2)],
    });

    rerender(params({ lastReconnectTime: 1000 }));

    await waitFor(() => expect(result.current.passages).toHaveLength(3));
    expect(result.current.passages[0]).toEqual(passage('c51', 51, 6, 'posted'));
    expect(result.current.status).toBe('ready');
  });

  it('keeps showing the list when loading again after a reconnect fails', async () => {
    const error = silenceConsoleError();
    const { result, rerender } = renderHook((props: UseAskedPassagesParams) => useAskedPassages(props), {
      initialProps: params(),
    });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    (RetrieveData as jest.Mock).mockResolvedValue({ error: true, status: 500, message: { message: 'down' } });

    rerender(params({ lastReconnectTime: 1000 }));

    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(result.current.status).toBe('ready');
    expect(result.current.passages).toHaveLength(2);
  });

  it('drops passages whose caption is no longer in the loaded transcript, such as after it was deleted', async () => {
    const { result, rerender } = renderHook((props: UseAskedPassagesParams) => useAskedPassages(props), {
      initialProps: params(),
    });
    await waitFor(() => expect(result.current.status).toBe('ready'));

    rerender(params({ transcript: feed({ chunks: [] }) }));

    expect(result.current.passages).toEqual([]);
  });

  it('loads the list again when a passage joins from a live count, to learn its Group Chat status', async () => {
    const { result, rerender } = renderHook((props: UseAskedPassagesParams) => useAskedPassages(props), {
      initialProps: params(),
    });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    (RetrieveData as jest.Mock).mockResolvedValue({
      passages: [passage('c51', 51, 4, 'posted'), passage('c53', 53, 2), passage('c50', 50, 2, 'posted')],
    });

    rerender(params({ transcript: feed({ askCounts: { c50: 2 } }) }));

    await waitFor(() => expect(result.current.passages.find(({ chunkId }) => chunkId === 'c50')?.groupChat).toBe('posted'));
    expect(RetrieveData).toHaveBeenCalledTimes(2);
    rerender(params({ transcript: feed({ askCounts: { c50: 3 } }) }));
    await act(async () => {});
    expect(RetrieveData).toHaveBeenCalledTimes(2);
  });

  it('keeps a Group Chat update for a passage the newer list leaves out', async () => {
    const { result, rerender } = renderHook((props: UseAskedPassagesParams) => useAskedPassages(props), {
      initialProps: params(),
    });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    act(() => handlerFor(socket, 'unpack:groupPost')({ chunkId: 'c50', status: 'posted' }));

    rerender(params({ lastReconnectTime: 1000 }));
    await waitFor(() => expect(RetrieveData).toHaveBeenCalledTimes(2));
    await act(async () => {});
    rerender(params({ lastReconnectTime: 1000, transcript: feed({ askCounts: { c50: 2 } }) }));
    await act(async () => {});

    expect(result.current.passages.find(({ chunkId }) => chunkId === 'c50')?.groupChat).toBe('posted');
  });

  it('keeps a Group Chat update that arrives while the list is loading', async () => {
    let respond: (value: unknown) => void = () => {};
    (RetrieveData as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => (respond = resolve)));
    const { result } = renderHook(() => useAskedPassages(params()));

    act(() => handlerFor(socket, 'unpack:groupPost')({ chunkId: 'c51', status: 'hidden' }));
    await act(async () => respond({ passages: [passage('c51', 51, 4, 'posted')] }));

    expect(result.current.passages[0]).toMatchObject({ chunkId: 'c51', groupChat: 'hidden' });
  });

  it('leaves out a caption a moderator hid, which the page keeps with no text', async () => {
    const hiddenChunks = [{ ...chunks[0], body: null }, { ...chunks[1], body: null }, chunks[2]] as PseudonymousMessage[];
    const { result } = renderHook(() =>
      useAskedPassages(params({ transcript: feed({ chunks: hiddenChunks, askCounts: { c50: 2 } }) })),
    );

    await waitFor(() => expect(result.current.status).toBe('ready'));

    expect(result.current.passages.map(({ chunkId }) => chunkId)).toEqual(['c53']);
  });

  it('stops listening when it unmounts', async () => {
    const { result, unmount } = renderHook(() => useAskedPassages(params()));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const onGroupPost = handlerFor(socket, 'unpack:groupPost');

    unmount();

    expect(socket.off).toHaveBeenCalledWith('unpack:groupPost', onGroupPost);
  });
});
