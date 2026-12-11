import { act, renderHook } from '@testing-library/react';
import {
  sendUnpackToPrivateChat,
  shareUnpackToGroupChat,
  useUnpackPreview,
  UNPACK_PREVIEW_DELAY_MS,
} from '../../hooks/useUnpackPreview';
import { SendData } from '../../utils';
import { UnpackSelection } from '../../types.internal';

jest.mock('../../utils', () => ({
  SendData: jest.fn(),
  Api: { get: jest.fn(() => ({ getAccessToken: jest.fn(() => 'token') })) },
}));

const mockSendData = SendData as jest.Mock;

const range: UnpackSelection = { startMessageId: 'c1', startOffset: 0, endMessageId: 'c1', endOffset: 40 };
const passcode = 'transcript-passcode';
const otherRange: UnpackSelection = { startMessageId: 'c2', startOffset: 0, endMessageId: 'c2', endOffset: 30 };

const preview = {
  askId: 'ask-1',
  explanation: {
    range,
    chunkIds: ['c1'],
    passage: { start: '2025-10-17T10:43:00Z', end: '2025-10-17T10:43:10Z' },
    quote: 'Precedential weight concentrates in a few circuits.',
    whatTheyreSaying: "A ruling's influence comes from a few appeals courts.",
    whyItMatters: 'Lower courts lean on fewer precedents.',
    terms: [],
    headline: 'Doctrinal half-life',
    visual: null,
  },
  askCounts: [{ chunkId: 'c1', count: 2, youAsked: false }],
};

const requestBody = (call: unknown[]) => JSON.parse((call[3] as RequestInit).body as string);

describe('useUnpackPreview', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockSendData.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('waits until the selection has been still for the delay before asking for a preview', async () => {
    mockSendData.mockResolvedValue(preview);
    const { result } = renderHook(() => useUnpackPreview('conv-1', range, passcode));

    expect(result.current.state).toEqual({ status: 'loading' });
    act(() => jest.advanceTimersByTime(UNPACK_PREVIEW_DELAY_MS - 1));
    expect(mockSendData).not.toHaveBeenCalled();

    await act(async () => jest.advanceTimersByTime(1));

    expect(mockSendData).toHaveBeenCalledTimes(1);
    expect(mockSendData.mock.calls[0][0]).toBe('unpack/conv-1/preview');
    expect(requestBody(mockSendData.mock.calls[0])).toEqual({ ...range, transcriptPasscode: passcode });
    expect(result.current.state).toEqual({
      status: 'ready',
      explanation: preview.explanation,
      askCounts: preview.askCounts,
    });
  });

  it('says where the card is when this participant already sent the passage to Private Chat', async () => {
    const sentToPrivateChat = { messageId: 'card-1', sentAt: '2025-10-17T13:52:00Z' };
    mockSendData.mockResolvedValue({ ...preview, sentToPrivateChat });
    const { result } = renderHook(() => useUnpackPreview('conv-1', range, passcode));

    await act(async () => jest.advanceTimersByTime(UNPACK_PREVIEW_DELAY_MS));

    expect(result.current.state).toEqual({
      status: 'ready',
      explanation: preview.explanation,
      askCounts: preview.askCounts,
      sentToPrivateChat,
    });
  });

  it('reads a preview from a server that sends no ask counts as nobody having asked', async () => {
    mockSendData.mockResolvedValue({ askId: preview.askId, explanation: preview.explanation });
    const { result } = renderHook(() => useUnpackPreview('conv-1', range, passcode));

    await act(async () => jest.advanceTimersByTime(UNPACK_PREVIEW_DELAY_MS));

    expect(result.current.state).toEqual({ status: 'ready', explanation: preview.explanation, askCounts: [] });
  });

  it('asks only about the newest selection when it changes before the delay ends', async () => {
    mockSendData.mockResolvedValue(preview);
    const { rerender } = renderHook(({ selected }) => useUnpackPreview('conv-1', selected, passcode), {
      initialProps: { selected: range },
    });

    act(() => jest.advanceTimersByTime(UNPACK_PREVIEW_DELAY_MS / 2));
    rerender({ selected: otherRange });
    await act(async () => jest.advanceTimersByTime(UNPACK_PREVIEW_DELAY_MS));

    expect(mockSendData).toHaveBeenCalledTimes(1);
    expect(requestBody(mockSendData.mock.calls[0])).toEqual({ ...otherRange, transcriptPasscode: passcode });
  });

  it('cancels a request that is still running when a newer selection replaces it', async () => {
    mockSendData.mockImplementation(() => new Promise(() => {}));
    const { rerender } = renderHook(({ selected }) => useUnpackPreview('conv-1', selected, passcode), {
      initialProps: { selected: range },
    });
    await act(async () => jest.advanceTimersByTime(UNPACK_PREVIEW_DELAY_MS));
    const firstSignal = (mockSendData.mock.calls[0][3] as RequestInit).signal!;

    rerender({ selected: otherRange });

    expect(firstSignal.aborted).toBe(true);
  });

  it('does not ask again when the same range comes back as a new object', async () => {
    mockSendData.mockResolvedValue(preview);
    const { rerender } = renderHook(({ selected }) => useUnpackPreview('conv-1', selected, passcode), {
      initialProps: { selected: range },
    });
    await act(async () => jest.advanceTimersByTime(UNPACK_PREVIEW_DELAY_MS));

    rerender({ selected: { ...range } });
    await act(async () => jest.advanceTimersByTime(UNPACK_PREVIEW_DELAY_MS));

    expect(mockSendData).toHaveBeenCalledTimes(1);
  });

  it('asks for nothing when there is no range', () => {
    const { result } = renderHook(() => useUnpackPreview('conv-1', null, passcode));
    act(() => jest.advanceTimersByTime(UNPACK_PREVIEW_DELAY_MS));

    expect(mockSendData).not.toHaveBeenCalled();
    expect(result.current.state).toEqual({ status: 'idle' });
  });

  it("reports the server's reason when the preview is refused", async () => {
    mockSendData.mockResolvedValue({ error: true, status: 503, message: 'Service Unavailable', reason: 'unpackFailed' });
    const { result } = renderHook(() => useUnpackPreview('conv-1', range, passcode));

    await act(async () => jest.advanceTimersByTime(UNPACK_PREVIEW_DELAY_MS));

    expect(result.current.state).toEqual({ status: 'error', reason: 'unpackFailed' });
  });

  it('logs a refused preview with its reason, but not the passcode', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockSendData.mockResolvedValue({ error: true, status: 429, reason: 'rateLimited' });
    renderHook(() => useUnpackPreview('conv-1', range, passcode));

    await act(async () => jest.advanceTimersByTime(UNPACK_PREVIEW_DELAY_MS));

    expect(warn).toHaveBeenCalledWith('Unpack preview refused', {
      conversationId: 'conv-1',
      range,
      status: 429,
      reason: 'rateLimited',
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain(passcode);
    warn.mockRestore();
  });

  it('reports an error with no reason when the request never got an answer', async () => {
    mockSendData.mockResolvedValue(undefined);
    const { result } = renderHook(() => useUnpackPreview('conv-1', range, passcode));

    await act(async () => jest.advanceTimersByTime(UNPACK_PREVIEW_DELAY_MS));

    expect(result.current.state).toEqual({ status: 'error', reason: undefined });
  });

  it('asks again right away when the participant retries', async () => {
    mockSendData.mockResolvedValueOnce({ error: true, status: 503, reason: 'unpackFailed' });
    mockSendData.mockResolvedValueOnce(preview);
    const { result } = renderHook(() => useUnpackPreview('conv-1', range, passcode));
    await act(async () => jest.advanceTimersByTime(UNPACK_PREVIEW_DELAY_MS));

    await act(async () => result.current.retry());

    expect(mockSendData).toHaveBeenCalledTimes(2);
    expect(result.current.state).toEqual({
      status: 'ready',
      explanation: preview.explanation,
      askCounts: preview.askCounts,
    });
  });
});

describe('sendUnpackToPrivateChat', () => {
  beforeEach(() => mockSendData.mockReset());

  it('sends the passage with Private Chat as the destination', async () => {
    mockSendData.mockResolvedValue({ askId: 'ask-1', status: 'sent', messageId: 'msg-1' });

    const result = await sendUnpackToPrivateChat('conv-1', range, passcode);

    expect(mockSendData).toHaveBeenCalledWith(
      'unpack/conv-1/send',
      { ...range, transcriptPasscode: passcode, destination: 'privateChat' },
      'token',
    );
    expect(result).toEqual({ ok: true, status: 'sent' });
  });

  it('says when the card will post once the explanation is written', async () => {
    mockSendData.mockResolvedValue({ askId: 'ask-1', status: 'pending' });

    expect(await sendUnpackToPrivateChat('conv-1', range, passcode)).toEqual({ ok: true, status: 'pending' });
  });

  it("returns the server's reason when sending is refused", async () => {
    mockSendData.mockResolvedValue({ error: true, status: 409, reason: 'noPrivateChat' });

    expect(await sendUnpackToPrivateChat('conv-1', range, passcode)).toEqual({ ok: false, reason: 'noPrivateChat' });
  });

  it('logs a refused send with its reason, even when no preview is left to show it', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockSendData.mockResolvedValue({ error: true, status: 403, reason: 'unpackerOff' });

    await sendUnpackToPrivateChat('conv-1', range, passcode);

    expect(warn).toHaveBeenCalledWith('Unpack send refused', {
      conversationId: 'conv-1',
      range,
      status: 403,
      reason: 'unpackerOff',
    });
    warn.mockRestore();
  });

  it('returns a failure with no reason when the request never got an answer', async () => {
    mockSendData.mockResolvedValue(undefined);

    expect(await sendUnpackToPrivateChat('conv-1', range, passcode)).toEqual({ ok: false, reason: undefined });
  });
});

describe('shareUnpackToGroupChat', () => {
  const sharePasscodes = { transcriptPasscode: passcode, chatPasscode: 'chat-passcode' };

  beforeEach(() => mockSendData.mockReset());

  it('shares the Private Chat card by its message ID, with the transcript and Group Chat passcodes', async () => {
    mockSendData.mockResolvedValue({ askId: 'ask-1', status: 'sent', messageId: 'post-1' });

    const result = await shareUnpackToGroupChat('conv-1', 'card-1', sharePasscodes);

    expect(mockSendData).toHaveBeenCalledWith(
      'unpack/conv-1/share',
      { messageId: 'card-1', transcriptPasscode: passcode, chatPasscode: 'chat-passcode' },
      'token',
    );
    expect(result).toEqual({ ok: true, status: 'sent', messageId: 'post-1' });
  });

  it('points at the existing post when Group Chat already explains the passage', async () => {
    mockSendData.mockResolvedValue({
      askId: 'ask-1',
      status: 'alreadyPosted',
      messageId: 'post-0',
      text: 'A post about this part of the talk is already in Group Chat.',
    });

    expect(await shareUnpackToGroupChat('conv-1', 'card-1', sharePasscodes)).toEqual({
      ok: true,
      status: 'alreadyPosted',
      messageId: 'post-0',
      text: 'A post about this part of the talk is already in Group Chat.',
    });
  });

  it("returns the server's reason when sharing is refused, and logs it", async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockSendData.mockResolvedValue({
      error: true,
      status: 429,
      reason: 'groupChatRateLimited',
      message: 'You can post to Group Chat once every 2 minutes.',
    });

    expect(await shareUnpackToGroupChat('conv-1', 'card-1', sharePasscodes)).toEqual({
      ok: false,
      reason: 'groupChatRateLimited',
      message: 'You can post to Group Chat once every 2 minutes.',
    });
    expect(warn).toHaveBeenCalledWith(
      'Unpack share refused',
      expect.objectContaining({ messageId: 'card-1', reason: 'groupChatRateLimited' }),
    );
    warn.mockRestore();
  });

  it('logs and reports a failure when the server gives no answer', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockSendData.mockResolvedValue(undefined);

    expect(await shareUnpackToGroupChat('conv-1', 'card-1', sharePasscodes)).toEqual({ ok: false, reason: undefined });
    expect(error).toHaveBeenCalledWith('Unpack share got no response', expect.objectContaining({ messageId: 'card-1' }));
    error.mockRestore();
  });
});
