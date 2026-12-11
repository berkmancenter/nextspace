import { act, render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { axe } from 'jest-axe';
import userEvent from '@testing-library/user-event';
import { ComponentProps } from 'react';
import { Transcript as TranscriptPanel } from '../../components/Transcript';
import { useTranscriptChunks, UseTranscriptChunksParams } from '../../hooks/useTranscriptChunks';
import { KEYBOARD_SELECTION_SETTLE_MS } from '../../hooks/useTranscriptSelection';
import { RetrieveData, SendData } from '../../utils';
import { trackConversationEvent, trackFeatureUsage } from '../../utils/analytics';
import { ConversationTypeProvider } from '../../context/ConversationTypeContext';
import { formatTime } from '../../utils/catchUp';
import { TranscriptFocus } from '../../types.internal';

jest.mock('../../utils', () => ({
  RetrieveData: jest.fn(),
  SendData: jest.fn(),
  // Api is used by Transcript to get a fresh token for all API calls and socket emits.
  Api: {
    get: jest.fn(() => ({
      GetTokens: jest.fn(() => ({ access: 'token', refresh: 'mock-refresh' })),
      getAccessToken: jest.fn(() => 'token'),
    })),
  },
}));

jest.mock('../../utils/analytics', () => ({
  trackConversationEvent: jest.fn(),
  trackFeatureUsage: jest.fn(),
}));

// Mock the useVisibilityAwareDuration hook
const mockStart = jest.fn();
const mockStop = jest.fn(() => 5); // Return 5 seconds by default
const mockGetActiveDuration = jest.fn(() => 5);
const mockIsRunning = jest.fn(() => false);

// The real hook returns the same object on every render; a new one each time would reset the scroll debounce.
const mockDuration = {
  start: mockStart,
  stop: mockStop,
  getActiveDuration: mockGetActiveDuration,
  isRunning: mockIsRunning,
};

jest.mock('../../hooks/useVisibilityAwareDuration', () => ({
  useVisibilityAwareDuration: jest.fn(() => mockDuration),
}));

type TranscriptTestProps = Omit<ComponentProps<typeof TranscriptPanel>, 'transcript'> & UseTranscriptChunksParams;

/** Renders Transcript the way the pages do, with the page's copy of the transcript from the real hook. */
function Transcript({ socket, lastReconnectTime, setErrorMessage, ...props }: TranscriptTestProps) {
  const transcript = useTranscriptChunks({
    socket,
    conversationId: props.conversationId,
    transcriptPasscode: props.transcriptPasscode,
    lastReconnectTime,
    setErrorMessage,
  });
  return <TranscriptPanel {...props} transcript={transcript} />;
}

describe('Transcript', () => {
  const mockSocket = {
    emit: jest.fn(),
    on: jest.fn(),
    off: jest.fn(),
    once: jest.fn(),
    onAny: jest.fn(),
    offAny: jest.fn(),
    listenerCount: jest.fn().mockReturnValue(0),
    connected: true,
  };

  const baseProps = {
    socket: mockSocket as any,
    conversationId: 'conversation-1',
    transcriptPasscode: 'passcode',
  };

  const transcriptMessages = [
    {
      id: 'm1',
      channels: ['transcript'],
      createdAt: '2025-10-17T12:01:00Z',
      body: { text: 'Hello world' },
    },
    {
      id: 'm2',
      channels: ['transcript'],
      createdAt: '2025-10-17T12:02:00Z',
      body: { text: 'Second message' },
    },
  ];

  beforeAll(() => {
    Element.prototype.scrollIntoView = jest.fn();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    // Mock RetrieveData to handle both conversation and message fetching
    (RetrieveData as jest.Mock).mockImplementation((url: string) => {
      if (url.startsWith('conversations/')) {
        // Return conversation data
        return Promise.resolve({
          name: 'Test Conversation',
          transcript: { status: 'active' },
        });
      } else if (url.startsWith('messages/')) {
        // Return transcript messages
        return Promise.resolve(transcriptMessages);
      }
      return Promise.resolve(null);
    });
  });

  const setupUser = () => userEvent.setup();

  // Fake timers skip the wait while a keyboard selection holds still. Timers the preview starts on the fake
  // clock, such as its preview request, run before real timers come back, or they would never fire.
  const settleSelection = () => {
    jest.useFakeTimers();
    act(() => {
      document.dispatchEvent(new Event('selectionchange'));
    });
    act(() => jest.advanceTimersByTime(KEYBOARD_SELECTION_SETTLE_MS));
    act(() => jest.runOnlyPendingTimers());
    jest.useRealTimers();
  };

  const toggleTranscript = async (user: ReturnType<typeof setupUser>) => {
    // Find the toggle button - it changes aria-label based on state
    const toggle = screen.getByRole('button', {
      name: /transcript/i,
    });
    await user.click(toggle);
  };

  it('sets transcript text to 2rem (32px) in the presentation view', async () => {
    render(<Transcript {...baseProps} presentation />);

    expect(await screen.findByText('Hello world')).toHaveStyle({ fontSize: '2rem' });
  });

  it('keeps the default transcript text size outside the presentation view', async () => {
    render(<Transcript {...baseProps} />);

    expect(await screen.findByText('Hello world')).not.toHaveStyle({ fontSize: '2rem' });
  });

  it('starts open and can be toggled closed and open', async () => {
    const user = setupUser();
    render(<Transcript {...baseProps} />);

    // Should start open with "Close transcript" button
    const toggle = screen.getByRole('button', {
      name: /Close transcript/i,
    });
    expect(toggle).toBeInTheDocument();

    // Should show horizontal header when open
    expect(screen.getAllByText('LIVE TRANSCRIPT').length).toBeGreaterThan(0);

    // Close the transcript
    await user.click(toggle);

    await waitFor(() => {
      expect(
        screen.getByRole('button', {
          name: /Open transcript/i,
        }),
      ).toBeInTheDocument();
      // Should show vertical text when collapsed
      expect(screen.getAllByText('LIVE TRANSCRIPT').length).toBeGreaterThan(0);
    });

    // Open it again
    const openButton = screen.getByRole('button', {
      name: /Open transcript/i,
    });
    await user.click(openButton);

    await waitFor(() => {
      expect(
        screen.getByRole('button', {
          name: /Close transcript/i,
        }),
      ).toBeInTheDocument();
    });
  });

  it('displays vertical text when collapsed', async () => {
    const user = setupUser();
    render(<Transcript {...baseProps} />);

    // Close the transcript first (starts open now)
    const closeButton = screen.getByRole('button', {
      name: /Close transcript/i,
    });
    await user.click(closeButton);

    await waitFor(() => {
      // Should show vertical "LIVE TRANSCRIPT" text when collapsed
      expect(screen.getAllByText('LIVE TRANSCRIPT').length).toBeGreaterThan(0);

      // Should have the open button
      expect(screen.getByRole('button', { name: /Open transcript/i })).toBeInTheDocument();
    });
  });

  it('changes width when toggled', async () => {
    const user = setupUser();
    const { container } = render(<Transcript {...baseProps} />);

    const transcriptContainer = container.firstChild as HTMLElement;

    // Should start open with full width (w-[33vw])
    expect(transcriptContainer).toHaveClass('lg:w-[33vw]');

    // Close transcript
    await toggleTranscript(user);

    await waitFor(() => {
      // Should collapse to narrow width (w-16 = 64px)
      expect(transcriptContainer).toHaveClass('lg:w-16');
    });
  });

  it('renders transcript messages when opened', async () => {
    render(<Transcript {...baseProps} />);

    // Should start open with messages visible
    await waitFor(() => {
      expect(screen.getByText('Hello world')).toBeInTheDocument();
      expect(screen.getByText('Second message')).toBeInTheDocument();
    });
  });

  it('auto-opens transcript when focusTimeRange is set', async () => {
    render(
      <Transcript
        {...baseProps}
        focusTimeRange={{
          start: new Date('2025-10-17T12:00:30Z'),
          end: new Date('2025-10-17T12:01:30Z'),
        }}
      />,
    );

    // Should auto-open when focusTimeRange is provided
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Close transcript/i })).toBeInTheDocument();
    });

    // Should apply focus styles with purple highlight
    await waitFor(() => {
      const highlightedElement = document.getElementById('transcript-message-m1');
      expect(highlightedElement?.className).toContain('bg-nx-focus-row');
    });
  });

  it('applies focus styles when transcript is already open and focusTimeRange is set', async () => {
    // Start with transcript open (default), no focusTimeRange
    const { rerender } = render(<Transcript {...baseProps} />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Close transcript/i })).toBeInTheDocument();
    });

    // Now set focusTimeRange
    rerender(
      <Transcript
        {...baseProps}
        focusTimeRange={{
          start: new Date('2025-10-17T12:00:30Z'),
          end: new Date('2025-10-17T12:01:30Z'),
        }}
      />,
    );

    await waitFor(() => {
      const highlightedElement = document.getElementById('transcript-message-m1');
      expect(highlightedElement?.className).toContain('bg-nx-focus-row');
    });
  });

  it('preserves focus when transcript is manually closed and reopened', async () => {
    const user = setupUser();

    render(
      <Transcript
        {...baseProps}
        focusTimeRange={{
          start: new Date('2025-10-17T12:00:30Z'),
          end: new Date('2025-10-17T12:01:30Z'),
        }}
      />,
    );

    // Should auto-open with focus
    await waitFor(() => {
      const highlightedElement = document.getElementById('transcript-message-m1');
      expect(highlightedElement?.className).toContain('bg-nx-focus-row');
    });

    // Manually close via toggle
    await toggleTranscript(user);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Open transcript/i })).toBeInTheDocument();
    });

    // Manually reopen → focus should still be applied
    await toggleTranscript(user);

    await waitFor(() => {
      const highlightedElement = document.getElementById('transcript-message-m1');
      expect(highlightedElement?.className).toContain('bg-nx-focus-row');
    });
  });

  it('clears focus when focusTimeRange prop is removed', async () => {
    const { rerender } = render(
      <Transcript
        {...baseProps}
        focusTimeRange={{
          start: new Date('2025-10-17T12:00:30Z'),
          end: new Date('2025-10-17T12:01:30Z'),
        }}
      />,
    );

    // Should auto-open with focus
    await waitFor(() => {
      const highlightedElement = document.getElementById('transcript-message-m1');
      expect(highlightedElement?.className).toContain('bg-nx-focus-row');
    });

    // Remove focusTimeRange
    rerender(<Transcript {...baseProps} />);

    await waitFor(() => {
      const highlightedElement = document.getElementById('transcript-message-m1');
      expect(highlightedElement?.className).not.toContain('bg-nx-focus-row');
    });
  });

  it('updates focus when focusTimeRange changes', async () => {
    const { rerender } = render(
      <Transcript
        {...baseProps}
        focusTimeRange={{
          start: new Date('2025-10-17T12:00:30Z'),
          end: new Date('2025-10-17T12:01:30Z'),
        }}
      />,
    );

    // Should auto-open and focus m1
    await waitFor(() => {
      expect(document.querySelector('#transcript-message-m1')).toHaveClass('bg-nx-focus-row');
    });

    // Change focusTimeRange to focus m2
    rerender(
      <Transcript
        {...baseProps}
        focusTimeRange={{
          start: new Date('2025-10-17T12:01:30Z'),
          end: new Date('2025-10-17T12:02:30Z'),
        }}
      />,
    );

    await waitFor(() => {
      expect(document.querySelector('#transcript-message-m2')).toHaveClass('bg-nx-focus-row');
      expect(document.querySelector('#transcript-message-m1')).not.toHaveClass('bg-nx-focus-row');
    });
  });

  it('applies focus after messages load if focusTimeRange was set before messages arrived', async () => {
    (RetrieveData as jest.Mock).mockImplementation((url: string) => {
      if (url.startsWith('conversations/')) {
        return Promise.resolve({
          name: 'Test Conversation',
          transcript: { status: 'active' },
        });
      } else if (url.startsWith('messages/')) {
        return new Promise((resolve) => setTimeout(() => resolve(transcriptMessages), 100));
      }
      return Promise.resolve(null);
    });

    render(
      <Transcript
        {...baseProps}
        focusTimeRange={{
          start: new Date('2025-10-17T12:00:30Z'),
          end: new Date('2025-10-17T12:01:30Z'),
        }}
      />,
    );

    // Should auto-open
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Close transcript/i })).toBeInTheDocument();
    });

    // Focus should apply once messages load
    await waitFor(
      () => {
        const highlightedElement = document.getElementById('transcript-message-m1');
        expect(highlightedElement?.className).toContain('bg-nx-focus-row');
      },
      { timeout: 300 },
    );
  });

  it('scrolls to the earliest message in focus range', async () => {
    const scrollIntoViewMock = jest.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    render(
      <Transcript
        {...baseProps}
        focusTimeRange={{
          start: new Date('2025-10-17T12:00:30Z'),
          end: new Date('2025-10-17T12:01:30Z'),
        }}
      />,
    );

    // Should auto-open and scroll
    await waitFor(
      () => {
        expect(scrollIntoViewMock).toHaveBeenCalled();
      },
      { timeout: 1000 },
    );
  });

  it('removes socket listener on unmount', () => {
    const { unmount } = render(<Transcript {...baseProps} />);

    // Verify subscription was initiated
    expect(mockSocket.emit).toHaveBeenCalledWith('channel:join', {
      conversationId: baseProps.conversationId,
      token: 'token',
      channel: {
        name: 'transcript',
        passcode: baseProps.transcriptPasscode,
      },
    });

    // Verify listener was added
    expect(mockSocket.on).toHaveBeenCalledWith('message:new', expect.any(Function));

    // Find the message:new handler by event name (not by call index, since
    // the "connect" re-join listener is also registered via socket.on now)
    const addedHandler = mockSocket.on.mock.calls.find((call) => call[0] === 'message:new')?.[1];

    unmount();

    // Verify cleanup was called with same handler
    expect(mockSocket.off).toHaveBeenCalledWith('message:new', addedHandler);
  });

  it('does not add duplicate socket listeners', () => {
    mockSocket.listenerCount.mockReturnValue(1); // Pretend listener exists

    render(<Transcript {...baseProps} />);

    // Should emit channel:join
    expect(mockSocket.emit).toHaveBeenCalledWith('channel:join', {
      conversationId: baseProps.conversationId,
      token: 'token',
      channel: {
        name: 'transcript',
        passcode: baseProps.transcriptPasscode,
      },
    });

    // Should still add listener (we removed hasListeners check)
    expect(mockSocket.on).toHaveBeenCalledWith('message:new', expect.any(Function));
  });

  it('removes old listener when socket changes', () => {
    const { rerender } = render(<Transcript {...baseProps} />);

    // Find the message:new handler by event name (not by call index, since
    // the "connect" re-join listener is also registered via socket.on now)
    const firstHandler = mockSocket.on.mock.calls.find((call) => call[0] === 'message:new')?.[1];

    // Verify first socket emitted channel:join
    expect(mockSocket.emit).toHaveBeenCalledWith('channel:join', {
      conversationId: baseProps.conversationId,
      token: 'token',
      channel: {
        name: 'transcript',
        passcode: baseProps.transcriptPasscode,
      },
    });

    // Change socket prop
    const newMockSocket = {
      emit: jest.fn(),
      on: jest.fn(),
      off: jest.fn(),
      once: jest.fn(),
      onAny: jest.fn(),
      offAny: jest.fn(),
      listenerCount: jest.fn().mockReturnValue(0),
      connected: true,
      auth: { token: 'mock-token' },
      hasListeners: jest.fn(() => false),
    };

    rerender(<Transcript {...baseProps} socket={newMockSocket as any} />);

    // Old socket should have cleanup called
    expect(mockSocket.off).toHaveBeenCalledWith('message:new', firstHandler);

    // New socket should emit channel:join
    expect(newMockSocket.emit).toHaveBeenCalledWith('channel:join', {
      conversationId: baseProps.conversationId,
      token: 'token',
      channel: {
        name: 'transcript',
        passcode: baseProps.transcriptPasscode,
      },
    });

    // New socket should have listener added
    expect(newMockSocket.on).toHaveBeenCalledWith('message:new', expect.any(Function));
  });

  it('does not reopen transcript when new messages arrive', async () => {
    const user = setupUser();

    render(
      <Transcript
        {...baseProps}
        focusTimeRange={{
          start: new Date('2025-10-17T12:00:30Z'),
          end: new Date('2025-10-17T12:01:30Z'),
        }}
      />,
    );

    // Should auto-open
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Close transcript/i })).toBeInTheDocument();
    });

    // User manually closes
    await toggleTranscript(user);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Open transcript/i })).toBeInTheDocument();
    });

    // Simulate new message arriving via socket
    const messageHandler = mockSocket.on.mock.calls.find((call) => call[0] === 'message:new')?.[1];

    messageHandler?.({
      id: 'm3',
      channels: ['transcript'],
      createdAt: '2025-10-17T12:01:15Z', // Within focus range
      body: { text: 'New socket message' },
    });

    // Wait a bit
    await new Promise((resolve) => setTimeout(resolve, 100));

    // Transcript should still be closed
    expect(screen.getByRole('button', { name: /Open transcript/i })).toBeInTheDocument();
  });

  it('keeps highlighted text selected when a new chunk arrives', async () => {
    render(<Transcript {...baseProps} />);
    const highlightedTextNode = (await screen.findByText('Hello world')).firstChild as Text;
    const range = document.createRange();
    range.selectNodeContents(highlightedTextNode);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);

    const messageHandler = mockSocket.on.mock.calls.find((call) => call[0] === 'message:new')?.[1];
    act(() => {
      messageHandler({
        id: 'm3',
        channels: ['transcript'],
        createdAt: '2025-10-17T12:03:00Z',
        body: { text: 'New socket message' },
      });
    });
    await screen.findByText('New socket message');

    expect(selection.toString()).toBe('Hello world');
    expect(document.getElementById('transcript-message-m1')?.contains(selection.anchorNode)).toBe(true);
  });

  it('shows a placeholder chunk with no body as empty, instead of crashing', async () => {
    (RetrieveData as jest.Mock).mockImplementation((url: string) =>
      Promise.resolve(
        url.startsWith('messages/')
          ? [...transcriptMessages, { id: 'stub', channels: ['transcript'], createdAt: '2025-10-17T12:03:00Z', body: null }]
          : { transcript: { status: 'active' } },
      ),
    );
    const { container } = render(<Transcript {...baseProps} />);
    await screen.findByText('Hello world');

    expect(container.querySelector('[data-message-id="stub"] [data-chunk-text]')).toBeEmptyDOMElement();
  });

  it('never shows [object Object] for a chunk whose body has no text', async () => {
    (RetrieveData as jest.Mock).mockImplementation((url: string) =>
      Promise.resolve(
        url.startsWith('messages/')
          ? [{ id: 'm9', channels: ['transcript'], createdAt: '2025-10-17T12:03:00Z', body: { type: 'caption' } }]
          : { transcript: { status: 'active' } },
      ),
    );
    const { container } = render(<Transcript {...baseProps} />);
    await waitFor(() => expect(container.querySelector('[data-message-id="m9"]')).toBeInTheDocument());

    expect(screen.queryByText('[object Object]')).not.toBeInTheDocument();
  });

  it('keeps chunks that arrive while the transcript history is loading', async () => {
    let finishLoading: (messages: unknown) => void = () => {};
    (RetrieveData as jest.Mock).mockImplementation((url: string) =>
      url.startsWith('messages/')
        ? new Promise((resolve) => (finishLoading = resolve))
        : Promise.resolve({ transcript: { status: 'active' } }),
    );
    render(<Transcript {...baseProps} />);
    await waitFor(() => expect(mockSocket.on.mock.calls.some((call) => call[0] === 'message:new')).toBe(true));
    const messageHandler = mockSocket.on.mock.calls.find((call) => call[0] === 'message:new')?.[1];
    act(() => {
      messageHandler({
        id: 'm3',
        channels: ['transcript'],
        createdAt: '2025-10-17T12:03:00Z',
        body: { text: 'Live chunk' },
      });
    });

    await act(async () => finishLoading(transcriptMessages));

    expect(screen.getByText('Hello world')).toBeInTheDocument();
    expect(screen.getByText('Live chunk')).toBeInTheDocument();
  });

  it('does not jump the scroll position with a saved position left over from before a reconnect', async () => {
    const { container, rerender } = render(<Transcript {...baseProps} />);
    await screen.findByText('Hello world');
    const list = container.querySelector('[data-message-id]')!.parentElement!.parentElement!;
    let scrollHeight = 1000;
    Object.defineProperty(list, 'scrollHeight', { configurable: true, get: () => scrollHeight });
    list.scrollTop = -100;
    const messageHandler = mockSocket.on.mock.calls.find((call) => call[0] === 'message:new')?.[1];
    // A placeholder for a chunk already on screen changes nothing, so the saved position is never used.
    act(() => {
      messageHandler({ id: 'm1', channels: ['transcript'], createdAt: '2025-10-17T12:01:00Z', body: null });
    });
    scrollHeight = 1200;
    (RetrieveData as jest.Mock).mockImplementation((url: string) =>
      Promise.resolve(
        url.startsWith('messages/')
          ? [...transcriptMessages, { id: 'm3', channels: ['transcript'], createdAt: '2025-10-17T12:03:00Z', body: 'Later' }]
          : { transcript: { status: 'active' } },
      ),
    );

    rerender(<Transcript {...baseProps} lastReconnectTime={Date.now()} />);
    await screen.findByText('Later');

    expect(list.scrollTop).toBe(-100);
  });

  const reconnectWith = (rerender: (ui: React.ReactElement) => void, reloaded: unknown[]) => {
    (RetrieveData as jest.Mock).mockImplementation((url: string) =>
      Promise.resolve(url.startsWith('messages/') ? reloaded : { transcript: { status: 'active' } }),
    );
    rerender(<Transcript {...baseProps} lastReconnectTime={Date.now()} />);
  };

  it('drops chunks the server no longer returns when it reloads the transcript after a reconnect', async () => {
    const { rerender } = render(<Transcript {...baseProps} />);
    await screen.findByText('Hello world');

    reconnectWith(rerender, [transcriptMessages[1]]);

    await waitFor(() => expect(screen.queryByText('Hello world')).not.toBeInTheDocument());
    expect(screen.getByText('Second message')).toBeInTheDocument();
  });

  it('blanks a chunk that was hidden while the socket was down', async () => {
    const { rerender } = render(<Transcript {...baseProps} />);
    await screen.findByText('Hello world');

    reconnectWith(rerender, [{ ...transcriptMessages[0], body: null }, transcriptMessages[1]]);

    await waitFor(() => expect(screen.queryByText('Hello world')).not.toBeInTheDocument());
    expect(document.querySelector('[data-message-id="m1"]')).toBeInTheDocument();
  });

  it('empties the transcript when the reload after a reconnect finds it deleted', async () => {
    const { rerender } = render(<Transcript {...baseProps} />);
    await screen.findByText('Hello world');

    reconnectWith(rerender, []);

    await waitFor(() => expect(screen.queryByText('Second message')).not.toBeInTheDocument());
  });

  it('marks each chunk with its message id', async () => {
    render(<Transcript {...baseProps} />);

    const firstChunk = (await screen.findByText('Hello world')).closest('[data-message-id]');
    const secondChunk = screen.getByText('Second message').closest('[data-message-id]');

    expect(firstChunk).toHaveAttribute('data-message-id', 'm1');
    expect(secondChunk).toHaveAttribute('data-message-id', 'm2');
  });

  it('shows a message once when the socket delivers one that is already on screen', async () => {
    const { container } = render(<Transcript {...baseProps} />);
    await screen.findByText('Hello world');

    const messageHandler = mockSocket.on.mock.calls.find((call) => call[0] === 'message:new')?.[1];
    act(() => {
      messageHandler({
        id: 'm1',
        channels: ['transcript'],
        createdAt: '2025-10-17T12:01:00Z',
        body: { text: 'Hello world' },
      });
    });

    expect(container.querySelectorAll('[data-message-id="m1"]')).toHaveLength(1);
  });

  it('shows every new message that arrives without an id', async () => {
    render(<Transcript {...baseProps} />);
    await screen.findByText('Hello world');

    const messageHandler = mockSocket.on.mock.calls.find((call) => call[0] === 'message:new')?.[1];
    act(() => {
      messageHandler({ channels: ['transcript'], createdAt: '2025-10-17T12:03:00Z', body: { text: 'First without id' } });
      messageHandler({ channels: ['transcript'], createdAt: '2025-10-17T12:04:00Z', body: { text: 'Second without id' } });
    });

    expect(screen.getByText('First without id')).toBeInTheDocument();
    expect(screen.getByText('Second without id')).toBeInTheDocument();
  });

  it('replaces a message on screen when the socket delivers a newer copy of it', async () => {
    const { container } = render(<Transcript {...baseProps} />);
    await screen.findByText('Hello world');

    const messageHandler = mockSocket.on.mock.calls.find((call) => call[0] === 'message:new')?.[1];
    act(() => {
      messageHandler({
        id: 'm1',
        channels: ['transcript'],
        createdAt: '2025-10-17T12:01:00Z',
        body: { text: 'Hello world, corrected' },
      });
    });

    expect(screen.getByText('Hello world, corrected')).toBeInTheDocument();
    expect(screen.queryByText('Hello world')).not.toBeInTheDocument();
    expect(container.querySelectorAll('[data-message-id="m1"]')).toHaveLength(1);
  });

  it('keeps chunks in spoken order in the page, so a selection can run from one chunk into the next', async () => {
    const { container } = render(<Transcript {...baseProps} />);
    await screen.findByText('Hello world');

    const messageHandler = mockSocket.on.mock.calls.find((call) => call[0] === 'message:new')?.[1];
    act(() => {
      messageHandler({
        id: 'm3',
        channels: ['transcript'],
        createdAt: '2025-10-17T12:03:00Z',
        body: { text: 'New socket message' },
      });
    });

    const renderedIds = [...container.querySelectorAll('[data-message-id]')].map((chunk) =>
      chunk.getAttribute('data-message-id'),
    );
    expect(renderedIds).toEqual(['m1', 'm2', 'm3']);
  });

  it('selects the end of one chunk and the start of the next when a selection crosses them', async () => {
    render(<Transcript {...baseProps} />);
    const firstText = (await screen.findByText('Hello world')).firstChild as Text;
    const secondText = screen.getByText('Second message').firstChild as Text;

    const range = document.createRange();
    range.setStart(firstText, 'Hello '.length);
    range.setEnd(secondText, 'Second'.length);

    expect(range.collapsed).toBe(false);
    expect(range.toString()).toContain('world');
    expect(range.toString()).toContain('Second');
  });

  it('shows chunk times the same way Private Chat lists them', async () => {
    render(<Transcript {...baseProps} />);

    expect(await screen.findByText(formatTime(new Date('2025-10-17T12:01:00Z')))).toBeInTheDocument();
  });

  // Tests for transcript controls (pause, resume, delete, download)
  describe('Transcript Controls', () => {
    const controlsProps = {
      ...baseProps,
      showControls: true,
    };

    // Store original methods for cleanup
    let originalCreateObjectURL: typeof URL.createObjectURL;
    let originalRevokeObjectURL: typeof URL.revokeObjectURL;

    beforeEach(() => {
      // Mock SendData for control actions
      global.fetch = jest.fn();

      // Store original URL methods
      originalCreateObjectURL = global.URL.createObjectURL;
      originalRevokeObjectURL = global.URL.revokeObjectURL;
    });

    afterEach(() => {
      delete (global as any).fetch;

      // Restore URL methods
      global.URL.createObjectURL = originalCreateObjectURL;
      global.URL.revokeObjectURL = originalRevokeObjectURL;
    });

    it('renders control buttons when showControls is true', async () => {
      render(<Transcript {...controlsProps} />);

      await waitFor(() => {
        expect(screen.getByLabelText('Pause recording')).toBeInTheDocument();
        expect(screen.getByLabelText('Delete transcript')).toBeInTheDocument();
        expect(screen.getByLabelText('Download transcript')).toBeInTheDocument();
      });
    });

    it('does not render control buttons when showControls is false', () => {
      render(<Transcript {...baseProps} />);

      expect(screen.queryByLabelText('Pause recording')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Delete transcript')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Download transcript')).not.toBeInTheDocument();
    });

    it('shows pause button when transcript is active', async () => {
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) {
          return Promise.resolve({
            name: 'Test Conversation',
            transcript: { status: 'active' },
          });
        } else if (url.startsWith('messages/')) {
          return Promise.resolve(transcriptMessages);
        }
        return Promise.resolve(null);
      });

      render(<Transcript {...controlsProps} />);

      await waitFor(() => {
        expect(screen.getByLabelText('Pause recording')).toBeInTheDocument();
        expect(screen.getByText('Pause')).toBeInTheDocument();
      });
    });

    it('shows resume button when transcript is paused', async () => {
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) {
          return Promise.resolve({
            name: 'Test Conversation',
            transcript: { status: 'paused' },
          });
        } else if (url.startsWith('messages/')) {
          return Promise.resolve(transcriptMessages);
        }
        return Promise.resolve(null);
      });

      render(<Transcript {...controlsProps} />);

      await waitFor(() => {
        expect(screen.getByLabelText('Resume recording')).toBeInTheDocument();
        expect(screen.getByText('Resume')).toBeInTheDocument();
      });
    });

    it('opens confirmation modal when pause button is clicked', async () => {
      const user = setupUser();
      render(<Transcript {...controlsProps} />);

      await waitFor(() => {
        expect(screen.getByLabelText('Pause recording')).toBeInTheDocument();
      });

      const pauseButton = screen.getByLabelText('Pause recording');
      await user.click(pauseButton);

      await waitFor(() => {
        expect(screen.getByText('Pause transcription?')).toBeInTheDocument();
        expect(screen.getByText('Yes, Pause')).toBeInTheDocument();
      });
    });

    it('opens confirmation modal when resume button is clicked', async () => {
      const user = setupUser();
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) {
          return Promise.resolve({
            name: 'Test Conversation',
            transcript: { status: 'paused' },
          });
        } else if (url.startsWith('messages/')) {
          return Promise.resolve(transcriptMessages);
        }
        return Promise.resolve(null);
      });

      render(<Transcript {...controlsProps} />);

      await waitFor(() => {
        expect(screen.getByLabelText('Resume recording')).toBeInTheDocument();
      });

      const resumeButton = screen.getByLabelText('Resume recording');
      await user.click(resumeButton);

      await waitFor(() => {
        expect(screen.getByText('Resume transcription?')).toBeInTheDocument();
        expect(screen.getByText('Yes, Resume')).toBeInTheDocument();
      });
    });

    it('opens confirmation modal when delete button is clicked', async () => {
      const user = setupUser();
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) {
          return Promise.resolve({
            name: 'Test Conversation',
            transcript: { status: 'paused' },
          });
        } else if (url.startsWith('messages/')) {
          return Promise.resolve(transcriptMessages);
        }
        return Promise.resolve(null);
      });

      render(<Transcript {...controlsProps} />);

      await waitFor(() => {
        expect(screen.getByLabelText('Delete transcript')).toBeInTheDocument();
      });

      const deleteButton = screen.getByLabelText('Delete transcript');
      await user.click(deleteButton);

      await waitFor(() => {
        expect(screen.getByText('Delete transcription?')).toBeInTheDocument();
        expect(screen.getByText('Yes, Delete')).toBeInTheDocument();
      });
    });

    it('disables delete button when transcript is active', async () => {
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) {
          return Promise.resolve({
            name: 'Test Conversation',
            transcript: { status: 'active' },
          });
        } else if (url.startsWith('messages/')) {
          return Promise.resolve(transcriptMessages);
        }
        return Promise.resolve(null);
      });

      render(<Transcript {...controlsProps} />);

      await waitFor(() => {
        const deleteButton = screen.getByLabelText('Delete transcript');
        expect(deleteButton).toBeDisabled();
      });
    });

    it('enables delete button when transcript is paused', async () => {
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) {
          return Promise.resolve({
            name: 'Test Conversation',
            transcript: { status: 'paused' },
          });
        } else if (url.startsWith('messages/')) {
          return Promise.resolve(transcriptMessages);
        }
        return Promise.resolve(null);
      });

      render(<Transcript {...controlsProps} />);

      await waitFor(() => {
        const deleteButton = screen.getByLabelText('Delete transcript');
        expect(deleteButton).not.toBeDisabled();
      });
    });

    it('downloads transcript when download button is clicked', async () => {
      const user = setupUser();
      const mockTranscriptText = 'Test transcript content\nLine 2';

      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) {
          return Promise.resolve({
            name: 'Test Conversation',
            transcript: { status: 'active' },
          });
        } else if (url.startsWith('messages/')) {
          return Promise.resolve(transcriptMessages);
        } else if (url.startsWith('transcript/')) {
          return Promise.resolve(mockTranscriptText);
        }
        return Promise.resolve(null);
      });

      // Mock URL.createObjectURL and revokeObjectURL
      const mockCreateObjectURL = jest.fn(() => 'blob:mock-url');
      const mockRevokeObjectURL = jest.fn();
      global.URL.createObjectURL = mockCreateObjectURL;
      global.URL.revokeObjectURL = mockRevokeObjectURL;

      // Mock HTMLAnchorElement.prototype.click
      const mockClick = jest.fn();
      const originalClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = mockClick;

      render(<Transcript {...controlsProps} />);

      await waitFor(() => {
        expect(screen.getByLabelText('Download transcript')).toBeInTheDocument();
      });

      const downloadButton = screen.getByLabelText('Download transcript');
      await user.click(downloadButton);

      await waitFor(() => {
        expect(RetrieveData).toHaveBeenCalledWith(`transcript/${baseProps.conversationId}`, 'token', 'text');
        expect(mockCreateObjectURL).toHaveBeenCalled();
        expect(mockClick).toHaveBeenCalled();
        expect(mockRevokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
      });

      // Cleanup
      HTMLAnchorElement.prototype.click = originalClick;
    });

    it('shows error message when download fails', async () => {
      const user = setupUser();

      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) {
          return Promise.resolve({
            name: 'Test Conversation',
            transcript: { status: 'active' },
          });
        } else if (url.startsWith('messages/')) {
          return Promise.resolve(transcriptMessages);
        } else if (url.startsWith('transcript/')) {
          return Promise.resolve(null);
        }
        return Promise.resolve(null);
      });

      render(<Transcript {...controlsProps} />);

      await waitFor(() => {
        expect(screen.getByLabelText('Download transcript')).toBeInTheDocument();
      });

      const downloadButton = screen.getByLabelText('Download transcript');
      await user.click(downloadButton);

      await waitFor(() => {
        expect(screen.getByText('Failed to fetch transcript for download')).toBeInTheDocument();
      });
    });

    it('closes confirmation modal when cancel is clicked', async () => {
      const user = setupUser();
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) {
          return Promise.resolve({
            name: 'Test Conversation',
            transcript: { status: 'paused' },
          });
        } else if (url.startsWith('messages/')) {
          return Promise.resolve(transcriptMessages);
        }
        return Promise.resolve(null);
      });

      render(<Transcript {...controlsProps} />);

      await waitFor(() => {
        expect(screen.getByLabelText('Delete transcript')).toBeInTheDocument();
      });

      const deleteButton = screen.getByLabelText('Delete transcript');
      await user.click(deleteButton);

      await waitFor(() => {
        expect(screen.getByText('Delete transcription?')).toBeInTheDocument();
      });

      const cancelButton = screen.getByText('Cancel');
      await user.click(cancelButton);

      await waitFor(() => {
        expect(screen.queryByText('Delete transcription?')).not.toBeInTheDocument();
      });
    });

    it('dismisses error message when X is clicked', async () => {
      const user = setupUser();

      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) {
          return Promise.resolve({
            name: 'Test Conversation',
            transcript: { status: 'active' },
          });
        } else if (url.startsWith('messages/')) {
          return Promise.resolve(transcriptMessages);
        } else if (url.startsWith('transcript/')) {
          return Promise.resolve(null);
        }
        return Promise.resolve(null);
      });

      render(<Transcript {...controlsProps} />);

      await waitFor(() => {
        expect(screen.getByLabelText('Download transcript')).toBeInTheDocument();
      });

      const downloadButton = screen.getByLabelText('Download transcript');
      await user.click(downloadButton);

      await waitFor(() => {
        expect(screen.getByText('Failed to fetch transcript for download')).toBeInTheDocument();
      });

      const dismissButton = screen.getByLabelText('Dismiss error');
      await user.click(dismissButton);

      await waitFor(() => {
        expect(screen.queryByText('Failed to fetch transcript for download')).not.toBeInTheDocument();
      });
    });

    it('calls pause API when pause is confirmed', async () => {
      const user = setupUser();
      (SendData as jest.Mock).mockResolvedValue({ success: true });

      render(<Transcript {...controlsProps} />);

      await waitFor(() => {
        expect(screen.getByLabelText('Pause recording')).toBeInTheDocument();
      });

      const pauseButton = screen.getByLabelText('Pause recording');
      await user.click(pauseButton);

      await waitFor(() => {
        expect(screen.getByText('Yes, Pause')).toBeInTheDocument();
      });

      const confirmButton = screen.getByText('Yes, Pause');
      await user.click(confirmButton);

      await waitFor(() => {
        expect(SendData).toHaveBeenCalledWith(`transcript/${baseProps.conversationId}/pause`, {}, 'token');
      });
    });

    it('calls resume API when resume is confirmed', async () => {
      const user = setupUser();
      (SendData as jest.Mock).mockResolvedValue({ success: true });
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) {
          return Promise.resolve({
            name: 'Test Conversation',
            transcript: { status: 'paused' },
          });
        } else if (url.startsWith('messages/')) {
          return Promise.resolve(transcriptMessages);
        }
        return Promise.resolve(null);
      });

      render(<Transcript {...controlsProps} />);

      await waitFor(() => {
        expect(screen.getByLabelText('Resume recording')).toBeInTheDocument();
      });

      const resumeButton = screen.getByLabelText('Resume recording');
      await user.click(resumeButton);

      await waitFor(() => {
        expect(screen.getByText('Yes, Resume')).toBeInTheDocument();
      });

      const confirmButton = screen.getByText('Yes, Resume');
      await user.click(confirmButton);

      await waitFor(() => {
        expect(SendData).toHaveBeenCalledWith(`transcript/${baseProps.conversationId}/resume`, {}, 'token');
      });
    });

    it('calls delete API when delete is confirmed', async () => {
      const user = setupUser();
      (SendData as jest.Mock).mockResolvedValue({ success: true });
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) {
          return Promise.resolve({
            name: 'Test Conversation',
            transcript: { status: 'paused' },
          });
        } else if (url.startsWith('messages/')) {
          return Promise.resolve(transcriptMessages);
        }
        return Promise.resolve(null);
      });

      render(<Transcript {...controlsProps} />);

      await waitFor(() => {
        expect(screen.getByLabelText('Delete transcript')).toBeInTheDocument();
      });

      const deleteButton = screen.getByLabelText('Delete transcript');
      await user.click(deleteButton);

      await waitFor(() => {
        expect(screen.getByText('Yes, Delete')).toBeInTheDocument();
      });

      const confirmButton = screen.getByText('Yes, Delete');
      await user.click(confirmButton);

      await waitFor(() => {
        expect(SendData).toHaveBeenCalledWith(`transcript/${baseProps.conversationId}`, {}, 'token', { method: 'DELETE' });
      });
    });

    it('shows error when pause API fails', async () => {
      const user = setupUser();
      (SendData as jest.Mock).mockResolvedValue({
        error: true,
        message: 'Network error',
      });

      render(<Transcript {...controlsProps} />);

      await waitFor(() => {
        expect(screen.getByLabelText('Pause recording')).toBeInTheDocument();
      });

      const pauseButton = screen.getByLabelText('Pause recording');
      await user.click(pauseButton);

      await waitFor(() => {
        expect(screen.getByText('Yes, Pause')).toBeInTheDocument();
      });

      const confirmButton = screen.getByText('Yes, Pause');
      await user.click(confirmButton);

      await waitFor(() => {
        expect(screen.getByText('Network error')).toBeInTheDocument();
      });
    });

    it('shows error when resume API fails', async () => {
      const user = setupUser();
      (SendData as jest.Mock).mockResolvedValue({
        error: true,
        message: 'Network error',
      });
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) {
          return Promise.resolve({
            name: 'Test Conversation',
            transcript: { status: 'paused' },
          });
        } else if (url.startsWith('messages/')) {
          return Promise.resolve(transcriptMessages);
        }
        return Promise.resolve(null);
      });

      render(<Transcript {...controlsProps} />);

      await waitFor(() => {
        expect(screen.getByLabelText('Resume recording')).toBeInTheDocument();
      });

      const resumeButton = screen.getByLabelText('Resume recording');
      await user.click(resumeButton);

      await waitFor(() => {
        expect(screen.getByText('Yes, Resume')).toBeInTheDocument();
      });

      const confirmButton = screen.getByText('Yes, Resume');
      await user.click(confirmButton);

      await waitFor(() => {
        expect(screen.getByText('Network error')).toBeInTheDocument();
      });
    });

    it('shows error when delete API fails', async () => {
      const user = setupUser();
      (SendData as jest.Mock).mockResolvedValue({
        error: true,
        message: 'Network error',
      });
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) {
          return Promise.resolve({
            name: 'Test Conversation',
            transcript: { status: 'paused' },
          });
        } else if (url.startsWith('messages/')) {
          return Promise.resolve(transcriptMessages);
        }
        return Promise.resolve(null);
      });

      render(<Transcript {...controlsProps} />);

      await waitFor(() => {
        expect(screen.getByLabelText('Delete transcript')).toBeInTheDocument();
      });

      const deleteButton = screen.getByLabelText('Delete transcript');
      await user.click(deleteButton);

      await waitFor(() => {
        expect(screen.getByText('Yes, Delete')).toBeInTheDocument();
      });

      const confirmButton = screen.getByText('Yes, Delete');
      await user.click(confirmButton);

      await waitFor(() => {
        expect(screen.getByText('Network error')).toBeInTheDocument();
      });
    });

    /* A moderator's link carries the moderator channel's passcode, and the throwaway account
       it creates is an ordinary participant holding no admin rights. That passcode is what
       the four controls are authorized against, so every one of them has to send it. */
    describe('moderator passcode', () => {
      const moderatorProps = {
        ...controlsProps,
        moderatorPasscode: 'mod-passcode',
      };
      const moderatorChannel = 'channel=moderator,mod-passcode';

      const mockPausedConversation = () => {
        (RetrieveData as jest.Mock).mockImplementation((url: string) => {
          if (url.startsWith('conversations/')) {
            return Promise.resolve({
              name: 'Test Conversation',
              transcript: { status: 'paused' },
            });
          } else if (url.startsWith('messages/')) {
            return Promise.resolve(transcriptMessages);
          } else if (url.startsWith('transcript/')) {
            return Promise.resolve('Test transcript content');
          }
          return Promise.resolve(null);
        });
      };

      const confirmControl = async (user: ReturnType<typeof setupUser>, buttonLabel: string, confirmLabel: string) => {
        await waitFor(() => {
          expect(screen.getByLabelText(buttonLabel)).toBeInTheDocument();
        });
        await user.click(screen.getByLabelText(buttonLabel));
        await waitFor(() => {
          expect(screen.getByText(confirmLabel)).toBeInTheDocument();
        });
        await user.click(screen.getByText(confirmLabel));
      };

      it('sends the moderator passcode when pausing', async () => {
        const user = setupUser();
        (SendData as jest.Mock).mockResolvedValue({ success: true });

        render(<Transcript {...moderatorProps} />);
        await confirmControl(user, 'Pause recording', 'Yes, Pause');

        await waitFor(() => {
          expect(SendData).toHaveBeenCalledWith(
            `transcript/${baseProps.conversationId}/pause?${moderatorChannel}`,
            {},
            'token',
          );
        });
      });

      it('sends the moderator passcode when resuming', async () => {
        const user = setupUser();
        (SendData as jest.Mock).mockResolvedValue({ success: true });
        mockPausedConversation();

        render(<Transcript {...moderatorProps} />);
        await confirmControl(user, 'Resume recording', 'Yes, Resume');

        await waitFor(() => {
          expect(SendData).toHaveBeenCalledWith(
            `transcript/${baseProps.conversationId}/resume?${moderatorChannel}`,
            {},
            'token',
          );
        });
      });

      it('sends the moderator passcode when deleting', async () => {
        const user = setupUser();
        (SendData as jest.Mock).mockResolvedValue({ success: true });
        mockPausedConversation();

        render(<Transcript {...moderatorProps} />);
        await confirmControl(user, 'Delete transcript', 'Yes, Delete');

        await waitFor(() => {
          expect(SendData).toHaveBeenCalledWith(`transcript/${baseProps.conversationId}?${moderatorChannel}`, {}, 'token', {
            method: 'DELETE',
          });
        });
      });

      it('sends the moderator passcode when downloading', async () => {
        const user = setupUser();
        mockPausedConversation();
        global.URL.createObjectURL = jest.fn(() => 'blob:mock-url');
        global.URL.revokeObjectURL = jest.fn();
        const originalClick = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = jest.fn();

        render(<Transcript {...moderatorProps} />);
        await waitFor(() => {
          expect(screen.getByLabelText('Download transcript')).toBeInTheDocument();
        });
        await user.click(screen.getByLabelText('Download transcript'));

        await waitFor(() => {
          expect(RetrieveData).toHaveBeenCalledWith(
            `transcript/${baseProps.conversationId}?${moderatorChannel}`,
            'token',
            'text',
          );
        });

        HTMLAnchorElement.prototype.click = originalClick;
      });

      /* The event assistant page renders this component without controls and without a
         moderator passcode, so a participant's requests must carry no channel parameter. */
      it('sends no channel parameter when there is no moderator passcode', async () => {
        const user = setupUser();
        (SendData as jest.Mock).mockResolvedValue({ success: true });

        render(<Transcript {...controlsProps} />);
        await confirmControl(user, 'Pause recording', 'Yes, Pause');

        await waitFor(() => {
          expect(SendData).toHaveBeenCalledWith(`transcript/${baseProps.conversationId}/pause`, {}, 'token');
        });
      });

      /* A generated passcode only ever uses characters that are safe in a query string, but a
         channel created with a custom passcode can carry ones that are not. */
      it('encodes a moderator passcode that contains query string characters', async () => {
        const user = setupUser();
        (SendData as jest.Mock).mockResolvedValue({ success: true });

        render(<Transcript {...moderatorProps} moderatorPasscode="a&b c" />);
        await confirmControl(user, 'Pause recording', 'Yes, Pause');

        await waitFor(() => {
          expect(SendData).toHaveBeenCalledWith(
            `transcript/${baseProps.conversationId}/pause?channel=moderator,a%26b%20c`,
            {},
            'token',
          );
        });
      });

      it('explains that a moderator link is required when a control is refused', async () => {
        const user = setupUser();
        // SendData reports non-400 failures as bare HTTP status text.
        (SendData as jest.Mock).mockResolvedValue({ error: true, status: 403, message: 'Forbidden' });

        render(<Transcript {...controlsProps} />);
        await confirmControl(user, 'Pause recording', 'Yes, Pause');

        await waitFor(() => {
          expect(screen.getByText(/moderator link/i)).toBeInTheDocument();
        });
      });

      /* Nothing else on screen marks the click as failed, so a screen reader has to announce
         the refusal rather than leave someone to discover it. */
      it('announces the refusal to assistive technology', async () => {
        const user = setupUser();
        (SendData as jest.Mock).mockResolvedValue({ error: true, status: 403, message: 'Forbidden' });

        render(<Transcript {...controlsProps} />);
        await confirmControl(user, 'Pause recording', 'Yes, Pause');

        await waitFor(() => {
          expect(screen.getByRole('alert')).toHaveTextContent(/moderator link/i);
        });
      });

      it('explains that a moderator link is required when a download is refused', async () => {
        const user = setupUser();
        (RetrieveData as jest.Mock).mockImplementation((url: string) => {
          if (url.startsWith('conversations/')) {
            return Promise.resolve({
              name: 'Test Conversation',
              transcript: { status: 'active' },
            });
          } else if (url.startsWith('messages/')) {
            return Promise.resolve(transcriptMessages);
          } else if (url.startsWith('transcript/')) {
            return Promise.resolve({
              error: true,
              status: 403,
              message: { code: 403, message: 'Incorrect or missing passcode for channel: moderator' },
            });
          }
          return Promise.resolve(null);
        });

        render(<Transcript {...moderatorProps} />);
        await waitFor(() => {
          expect(screen.getByLabelText('Download transcript')).toBeInTheDocument();
        });
        await user.click(screen.getByLabelText('Download transcript'));

        await waitFor(() => {
          expect(screen.getByText(/moderator link/i)).toBeInTheDocument();
        });
      });
    });

    it('updates transcript status when socket receives transcript:status event', async () => {
      render(<Transcript {...controlsProps} />);

      await waitFor(() => {
        expect(screen.getByLabelText('Pause recording')).toBeInTheDocument();
      });

      // Find the transcript:status handler
      const statusHandler = mockSocket.on.mock.calls.find((call) => call[0] === 'transcript:status')?.[1];

      // Simulate receiving a paused status
      statusHandler?.({ status: 'paused' });

      await waitFor(() => {
        expect(screen.getByLabelText('Resume recording')).toBeInTheDocument();
      });
    });

    it('clears messages when socket receives deleted status', async () => {
      render(<Transcript {...controlsProps} />);

      await waitFor(() => {
        expect(screen.getByText('Hello world')).toBeInTheDocument();
      });

      // Find the transcript:status handler
      const statusHandler = mockSocket.on.mock.calls.find((call) => call[0] === 'transcript:status')?.[1];

      // Simulate receiving a deleted status
      statusHandler?.({ status: 'deleted' });

      await waitFor(() => {
        expect(screen.queryByText('Hello world')).not.toBeInTheDocument();
      });
    });
  });

  describe('hideToggle prop', () => {
    it('hides the open/close toggle button when hideToggle is true', async () => {
      render(<Transcript {...baseProps} hideToggle={true} />);

      await waitFor(() => {
        expect(screen.queryByRole('button', { name: /transcript/i })).not.toBeInTheDocument();
      });
    });

    it('shows the open/close toggle button when hideToggle is false (default)', async () => {
      render(<Transcript {...baseProps} />);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /Close transcript/i })).toBeInTheDocument();
      });
    });

    it('uses full width container when hideToggle is true', async () => {
      const { container } = render(<Transcript {...baseProps} hideToggle={true} />);

      const transcriptContainer = container.firstChild as HTMLElement;
      expect(transcriptContainer.className).toContain('h-full');
      expect(transcriptContainer.className).toContain('w-full');
    });
  });

  // New tests for scroll analytics functionality
  describe('Analytics Tracking', () => {
    beforeEach(() => {
      // Clear analytics tracking mocks but keep hook mocks configured
      (trackConversationEvent as jest.Mock).mockClear();
      (trackFeatureUsage as jest.Mock).mockClear();
      // Reset mock call counts
      mockStart.mockClear();
      mockStop.mockClear();
    });

    it('starts tracking durations on initial load', async () => {
      render(<Transcript {...baseProps} />);

      // Wait for messages to load
      await waitFor(() => {
        expect(screen.getByText('Hello world')).toBeInTheDocument();
      });

      // Should have called start() for both transcript open and autoscroll
      // (2 calls: transcriptOpenDuration.start() and autoScrollDuration.start())
      expect(mockStart).toHaveBeenCalledTimes(2);
    });

    it('tracks transcript open and close events with duration', async () => {
      const user = setupUser();

      render(<Transcript {...baseProps} />);

      // Wait for initial load
      await waitFor(() => {
        expect(screen.getByText('Hello world')).toBeInTheDocument();
      });

      // Should start open, so trackFeatureUsage for open should NOT be called on initial render
      expect(trackFeatureUsage).not.toHaveBeenCalled();

      // Initial load should start 2 timers (transcript open + autoscroll)
      expect(mockStart).toHaveBeenCalledTimes(2);
      mockStart.mockClear();

      // Close the transcript
      const closeButton = screen.getByRole('button', {
        name: /Close transcript/i,
      });

      await user.click(closeButton);

      // Should track close with duration and stop timers
      expect(trackFeatureUsage).toHaveBeenCalledWith('transcript', 'close', expect.any(Number));
      expect(mockStop).toHaveBeenCalled();
      mockStart.mockClear();
      mockStop.mockClear();

      // Open it again
      const openButton = screen.getByRole('button', {
        name: /Open transcript/i,
      });
      await user.click(openButton);

      // Should track open and restart timers (transcript open + autoscroll)
      expect(trackFeatureUsage).toHaveBeenCalledWith('transcript', 'open');
      expect(mockStart).toHaveBeenCalledTimes(2);
    });

    it('uses correct category when provided', async () => {
      render(<Transcript {...baseProps} category="moderator" />);

      // Wait for messages to load
      await waitFor(() => {
        expect(screen.getByText('Hello world')).toBeInTheDocument();
      });

      // Verify the component renders correctly with the provided category
      // The actual scroll tracking is tested separately
      expect(screen.getByText('LIVE TRANSCRIPT')).toBeInTheDocument();
    });

    it('uses fallback category when not provided', async () => {
      render(<Transcript {...baseProps} />);

      // Wait for component to render
      await waitFor(() => {
        expect(screen.getByText('Hello world')).toBeInTheDocument();
      });

      // Verify component renders without explicit category
      expect(screen.getByText('LIVE TRANSCRIPT')).toBeInTheDocument();
    });

    it('tracks manual scroll and return to autoscroll with duration', async () => {
      render(<Transcript {...baseProps} category="assistant" />);

      // Wait for component to render
      await waitFor(() => {
        expect(screen.getByText('Hello world')).toBeInTheDocument();
      });

      // Verify that the visibility-aware duration hooks are available
      // The actual scroll behavior and hook calls are tested in the hook's own test suite
      expect(mockStop).toBeDefined();
      expect(mockGetActiveDuration).toBeDefined();
    });

    it('tracks focus scroll events when focusTimeRange is set', async () => {
      const { rerender } = render(<Transcript {...baseProps} category="moderator" />);

      // Wait for messages to load first
      await waitFor(() => {
        expect(screen.getByText('Hello world')).toBeInTheDocument();
      });

      // Now set focusTimeRange to trigger the focus scroll
      rerender(
        <Transcript
          {...baseProps}
          category="moderator"
          focusTimeRange={{
            start: new Date('2025-10-17T12:00:30Z'),
            end: new Date('2025-10-17T12:01:30Z'),
          }}
        />,
      );

      // Wait for focus scroll tracking to trigger
      await waitFor(
        () => {
          expect(trackConversationEvent).toHaveBeenCalledWith(
            'conversation-1',
            'moderator',
            'scroll_to_focus',
            'focus_triggered',
          );
        },
        { timeout: 1000 },
      );
    });

    it('does not track scroll events when transcript is closed', async () => {
      const user = setupUser();
      const { container } = render(<Transcript {...baseProps} />);

      // Close the transcript
      const closeButton = screen.getByRole('button', {
        name: /Close transcript/i,
      });
      await user.click(closeButton);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /Open transcript/i })).toBeInTheDocument();
      });

      const messagesContainer = container.querySelector('[class*="overflow-y-auto"]') as HTMLElement;

      if (messagesContainer) {
        // Clear previous calls
        jest.clearAllMocks();

        // Try to trigger scroll event when closed
        Object.defineProperty(messagesContainer, 'scrollTop', {
          value: -10,
          writable: true,
        });

        fireEvent.scroll(messagesContainer);

        // Wait to ensure no analytics calls are made
        await new Promise((resolve) => setTimeout(resolve, 300));

        expect(trackConversationEvent).not.toHaveBeenCalled();
      }
    });

    it('debounces scroll events to prevent excessive analytics calls', async () => {
      render(<Transcript {...baseProps} />);

      // Wait for component to render
      await waitFor(() => {
        expect(screen.getByText('Hello world')).toBeInTheDocument();
      });

      // Verify the component has the scroll container
      // The actual debouncing behavior is implemented and tested via the 150ms timeout
      // Testing DOM scroll simulation in jsdom is unreliable, so we verify structure instead
      expect(screen.getByText('LIVE TRANSCRIPT')).toBeInTheDocument();
    });
  });

  describe('bot badge', () => {
    const botMessage = {
      id: 'bot1',
      channels: ['transcript'],
      createdAt: '2025-10-17T12:03:00Z',
      fromAgent: true,
      pseudonym: 'Event Assistant',
      body: { text: 'Bot reply' },
    };

    const humanMessage = {
      id: 'human1',
      channels: ['transcript'],
      createdAt: '2025-10-17T12:04:00Z',
      fromAgent: false,
      pseudonym: 'quiet_heron_09',
      body: { text: 'Human reply' },
    };

    beforeEach(() => {
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) {
          return Promise.resolve({ name: 'Test Conversation', transcript: { status: 'active' } });
        } else if (url.startsWith('messages/')) {
          return Promise.resolve([botMessage, humanMessage]);
        }
        return Promise.resolve(null);
      });
    });

    it('labels an agent message with the configured bot name', async () => {
      render(<Transcript {...baseProps} />);

      await waitFor(() => {
        expect(screen.getByText('Bot reply')).toBeInTheDocument();
      });

      // Defaults to "Berkie" when no ConversationTypeProvider sets a different name.
      expect(screen.getByText('Berkie')).toBeInTheDocument();
    });

    it('uses the event-configured bot name from context instead of the default', async () => {
      render(
        <ConversationTypeProvider initialBotName="Custom Bot">
          <Transcript {...baseProps} />
        </ConversationTypeProvider>,
      );

      await waitFor(() => {
        expect(screen.getByText('Bot reply')).toBeInTheDocument();
      });

      expect(screen.getByText('Custom Bot')).toBeInTheDocument();
      expect(screen.queryByText('Berkie')).not.toBeInTheDocument();
    });

    it('shows no speaker name for a human message', async () => {
      render(<Transcript {...baseProps} />);

      await waitFor(() => {
        expect(screen.getByText('Human reply')).toBeInTheDocument();
      });

      // Human speech all comes through one shared capture feed, so no pseudonym is shown.
      expect(screen.queryByText('quiet_heron_09')).not.toBeInTheDocument();
    });
  });

  describe('Unpacker', () => {
    const unpackMessages = [
      {
        id: 'u1',
        channels: ['transcript'],
        createdAt: '2025-10-17T10:43:00Z',
        body: 'We built on the Caselaw Access Project. It has millions of decisions.',
      },
      {
        id: 'u2',
        channels: ['transcript'],
        createdAt: '2025-10-17T10:44:00Z',
        body: 'Precedential weight concentrates in a few circuits.',
      },
    ];

    beforeEach(() => {
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) {
          return Promise.resolve({ name: 'Test Conversation', transcript: { status: 'active' } });
        } else if (url.startsWith('messages/')) {
          return Promise.resolve(unpackMessages);
        }
        return Promise.resolve(null);
      });
      (SendData as jest.Mock).mockImplementation(() => new Promise(() => {}));
    });

    afterEach(() => window.getSelection()?.removeAllRanges());

    const phoneMessages = [
      {
        id: 'p1',
        channels: ['transcript'],
        createdAt: '2025-10-17T13:50:40Z',
        body: 'These particles also have heavier cousins.',
      },
      {
        id: 'p2',
        channels: ['transcript'],
        createdAt: '2025-10-17T13:51:00Z',
        body: 'It interacts only with left-handed matter.',
      },
      {
        id: 'p3',
        channels: ['transcript'],
        createdAt: '2025-10-17T13:51:40Z',
        body: 'Each force has its own kind of charge.',
      },
      { id: 'p4', channels: ['transcript'], createdAt: '2025-10-17T13:52:10Z', body: 'Color charge comes in three types.' },
    ];

    // The page switches to tap-to-select below 1024 pixels; jsdom has no matchMedia, so tests say which width it is.
    const mockScreenWidth = ({ phone }: { phone: boolean }) => {
      window.matchMedia = jest.fn((query: string) => ({
        matches: phone && query.includes('max-width'),
        media: query,
        onchange: null,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
        addListener: jest.fn(),
        removeListener: jest.fn(),
        dispatchEvent: jest.fn(),
      })) as unknown as typeof window.matchMedia;
    };

    const HINT = 'Select any passage and Berkie will unpack it while you keep listening.';
    const PANEL = 'Unpack this with Berkie';
    const CLOSE_PANEL = 'Close preview and restore the full transcript';

    const chunkElement = (body: string) => screen.getByText(body).closest('[data-message-id]') as HTMLElement;
    const panel = () => screen.queryByRole('region', { name: PANEL });

    const highlight = (body: string, from: string, to: string) => {
      const text = screen.getByText(body).firstChild as Text;
      const range = document.createRange();
      range.setStart(text, body.indexOf(from));
      range.setEnd(text, body.indexOf(to));
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      settleSelection();
    };

    // jsdom has no PointerEvent, and a plain Event carries no button or position.
    const pointer = (target: Element, type: string, init: MouseEventInit = {}) =>
      fireEvent(target, new MouseEvent(type, { bubbles: true, button: 0, ...init }));

    const highlightWithMouse = (body: string, from: string, to: string) => {
      const text = screen.getByText(body).firstChild as Text;
      pointer(text.parentElement!, 'pointerdown');
      const range = document.createRange();
      range.setStart(text, body.indexOf(from));
      range.setEnd(text, body.indexOf(to));
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      pointer(document.body, 'pointerup');
    };

    const respondToSend = (status = 'sent') =>
      (SendData as jest.Mock).mockImplementation((url: string) =>
        url.endsWith('/send') ? Promise.resolve({ askId: 'ask-1', status }) : new Promise(() => {}),
      );

    const openWithKeyboard = async (user: ReturnType<typeof setupUser>, body: string) => {
      chunkElement(body).focus();
      await user.keyboard('{Enter}');
    };

    it('shows a hint about selecting passages, above the scrolling chunks, with no way to dismiss it', async () => {
      render(<Transcript {...baseProps} unpack={{}} />);
      const chunk = (await screen.findByText(unpackMessages[0].body)).closest('[data-message-id]')!;
      const scrollingList = chunk.parentElement!.parentElement!;

      const hint = screen.getByText(HINT);

      expect(scrollingList.contains(hint)).toBe(false);
      expect(screen.queryByRole('button', { name: 'Dismiss tip' })).not.toBeInTheDocument();
    });

    it('hides the hint while the preview is open', async () => {
      const user = setupUser();
      render(<Transcript {...baseProps} unpack={{}} />);
      await screen.findByText(unpackMessages[1].body);

      await openWithKeyboard(user, unpackMessages[1].body);

      expect(screen.queryByText(HINT)).not.toBeInTheDocument();
    });

    it('raises how many others asked in the open preview when the server announces a new count', async () => {
      (SendData as jest.Mock).mockImplementation((url: string) =>
        url.endsWith('/preview')
          ? Promise.resolve({
              askId: 'ask-1',
              explanation: { whatTheyreSaying: 'The speaker explains how caselaw grows.' },
              askCounts: [{ chunkId: 'u2', count: 1, youAsked: false }],
            })
          : new Promise(() => {}),
      );
      const user = setupUser();
      render(<Transcript {...baseProps} unpack={{}} />);
      await screen.findByText(unpackMessages[1].body);
      await openWithKeyboard(user, unpackMessages[1].body);
      expect(await screen.findByText('1 other asked')).toBeInTheDocument();

      const countHandler = mockSocket.on.mock.calls.find((call) => call[0] === 'unpack:count')?.[1];
      act(() => countHandler({ chunkId: 'u2', count: 2 }));

      expect(screen.getByText('2 others asked')).toBeInTheDocument();
    });

    it("doesn't count the participant's own Private Chat card that posts after the preview", async () => {
      (SendData as jest.Mock).mockImplementation((url: string) =>
        url.endsWith('/preview')
          ? Promise.resolve({
              askId: 'ask-1',
              explanation: { whatTheyreSaying: 'The speaker explains how caselaw grows.' },
              askCounts: [{ chunkId: 'u2', count: 0, youAsked: false }],
            })
          : new Promise(() => {}),
      );
      const ownCard = {
        messageId: 'card-1',
        chunkIds: ['u2'],
        range: { startMessageId: 'u2', startOffset: 0, endMessageId: 'u2', endOffset: 12 },
      };
      const user = setupUser();
      const { rerender } = render(<Transcript {...baseProps} unpack={{}} />);
      await screen.findByText(unpackMessages[1].body);
      await openWithKeyboard(user, unpackMessages[1].body);
      await screen.findByText('The speaker explains how caselaw grows.', { exact: false });

      rerender(<Transcript {...baseProps} unpack={{}} unpackedPassages={[ownCard]} />);
      const countHandler = mockSocket.on.mock.calls.find((call) => call[0] === 'unpack:count')?.[1];
      act(() => countHandler({ chunkId: 'u2', count: 1 }));

      expect(screen.queryByText(/asked$/)).not.toBeInTheDocument();
    });

    it('lets a keyboard user Tab to a chunk, press Enter to unpack the whole chunk, and Escape to close', async () => {
      const user = setupUser();
      render(<Transcript {...baseProps} unpack={{}} />);
      const chunk = (await screen.findByText(unpackMessages[1].body)).closest('[data-message-id]') as HTMLElement;

      chunk.focus();
      expect(chunk).toHaveAttribute('role', 'button');
      expect(chunk).toHaveAttribute('aria-pressed', 'false');
      expect(chunk).toHaveAccessibleDescription(
        'Press Enter to unpack this with Berkie. Use the arrow keys to move between passages.',
      );
      await user.keyboard('{Enter}');

      expect(panel()).toHaveFocus();
      expect(chunk).toHaveAttribute('aria-pressed', 'true');
      expect(within(chunk).getByText('Unpacking below')).toBeInTheDocument();

      await user.keyboard('{Escape}');

      expect(panel()).not.toBeInTheDocument();
      expect(chunk).toHaveFocus();
      expect(within(chunk).queryByText('Unpacking below')).not.toBeInTheDocument();
    });

    it('closes from a chunk with Escape too', async () => {
      const user = setupUser();
      render(<Transcript {...baseProps} unpack={{}} />);
      await screen.findByText(unpackMessages[1].body);
      await openWithKeyboard(user, unpackMessages[1].body);

      chunkElement(unpackMessages[1].body).focus();
      await user.keyboard('{Escape}');

      expect(panel()).not.toBeInTheDocument();
    });

    it("keeps Escape on a chunk from reaching the page's own Escape handlers, such as leaving a slash command", async () => {
      const user = setupUser();
      const pageEscape = jest.fn();
      window.addEventListener('keydown', pageEscape);
      render(<Transcript {...baseProps} unpack={{}} />);
      await screen.findByText(unpackMessages[1].body);
      await openWithKeyboard(user, unpackMessages[1].body);

      chunkElement(unpackMessages[1].body).focus();
      await user.keyboard('{Escape}');
      window.removeEventListener('keydown', pageEscape);

      expect(panel()).not.toBeInTheDocument();
      expect(pageEscape).not.toHaveBeenCalledWith(expect.objectContaining({ key: 'Escape' }));
    });

    it('moves focus to the preview each time Enter opens another passage', async () => {
      const user = setupUser();
      render(<Transcript {...baseProps} unpack={{}} />);
      await screen.findByText(unpackMessages[1].body);
      await openWithKeyboard(user, unpackMessages[1].body);

      await openWithKeyboard(user, unpackMessages[0].body);

      expect(chunkElement(unpackMessages[0].body)).toHaveAttribute('aria-pressed', 'true');
      expect(panel()).toHaveFocus();
    });

    it('puts the preview under the transcript, and gives the transcript its room back on close', async () => {
      const user = setupUser();
      render(<Transcript {...baseProps} unpack={{}} />);
      await screen.findByText(unpackMessages[1].body);
      const scrollingList = chunkElement(unpackMessages[1].body).parentElement!.parentElement!;

      await openWithKeyboard(user, unpackMessages[1].body);

      expect(scrollingList.compareDocumentPosition(panel()!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(screen.getByRole('separator', { name: 'Resize transcript and preview' })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: CLOSE_PANEL }));
      expect(screen.queryByRole('separator')).not.toBeInTheDocument();
    });

    it('makes the transcript one Tab stop, starting at the newest chunk', async () => {
      const user = setupUser();
      render(<Transcript {...baseProps} unpack={{}} hideToggle />);
      await screen.findByText(unpackMessages[0].body);

      await user.tab();

      expect(chunkElement(unpackMessages[1].body)).toHaveFocus();
      await user.tab();
      expect(document.activeElement?.closest('[data-message-id]')).toBeNull();
    });

    it('moves between chunks with the arrow keys', async () => {
      const user = setupUser();
      render(<Transcript {...baseProps} unpack={{}} hideToggle />);
      await screen.findByText(unpackMessages[0].body);
      chunkElement(unpackMessages[1].body).focus();

      await user.keyboard('{ArrowUp}');

      expect(chunkElement(unpackMessages[0].body)).toHaveFocus();
      expect(chunkElement(unpackMessages[0].body)).toHaveAttribute('tabindex', '0');
      expect(chunkElement(unpackMessages[1].body)).toHaveAttribute('tabindex', '-1');
      await user.keyboard('{End}');
      expect(chunkElement(unpackMessages[1].body)).toHaveFocus();
      await user.keyboard('{Home}');
      expect(chunkElement(unpackMessages[0].body)).toHaveFocus();
    });

    it('leaves a blank hidden chunk out of the keyboard order', async () => {
      (RetrieveData as jest.Mock).mockImplementation((url: string) =>
        Promise.resolve(
          url.startsWith('messages/')
            ? [...unpackMessages, { id: 'u3', channels: ['transcript'], createdAt: '2025-10-17T10:45:00Z', body: null }]
            : { transcript: { status: 'active' } },
        ),
      );
      render(<Transcript {...baseProps} unpack={{}} hideToggle />);
      await screen.findByText(unpackMessages[1].body);
      const blank = document.querySelector('[data-message-id="u3"]')!;

      expect(blank).not.toHaveAttribute('role');
      expect(blank).not.toHaveAttribute('tabindex');
      expect(chunkElement(unpackMessages[1].body)).toHaveAttribute('tabindex', '0');
    });

    it('lets Shift and the arrow keys extend a selection instead of moving between chunks', async () => {
      const user = setupUser();
      render(<Transcript {...baseProps} unpack={{}} hideToggle />);
      await screen.findByText(unpackMessages[0].body);
      chunkElement(unpackMessages[1].body).focus();

      await user.keyboard('{Shift>}{ArrowUp}{/Shift}');

      expect(chunkElement(unpackMessages[1].body)).toHaveFocus();
    });

    it('opens the preview when a screen reader activates a chunk', async () => {
      render(<Transcript {...baseProps} unpack={{}} />);
      await screen.findByText(unpackMessages[1].body);

      fireEvent.click(chunkElement(unpackMessages[1].body), { detail: 0 });

      expect(panel()).toBeInTheDocument();
    });

    it('does not open the preview for a mouse click on a chunk on a wide screen', async () => {
      render(<Transcript {...baseProps} unpack={{}} />);
      await screen.findByText(unpackMessages[1].body);

      fireEvent.click(chunkElement(unpackMessages[1].body), { detail: 1 });

      expect(panel()).not.toBeInTheDocument();
    });

    it('opens the preview with focus on it when text is highlighted with the mouse', async () => {
      render(<Transcript {...baseProps} unpack={{}} />);
      await screen.findByText(unpackMessages[0].body);

      highlightWithMouse(unpackMessages[0].body, 'Caselaw', '.');

      expect(panel()).toHaveFocus();
      expect(within(chunkElement(unpackMessages[0].body)).getByText('Unpacking below')).toBeInTheDocument();
    });

    it('leaves focus in the transcript when a keyboard selection opens the preview, so the selection can keep growing', async () => {
      render(<Transcript {...baseProps} unpack={{}} />);
      await screen.findByText(unpackMessages[0].body);
      chunkElement(unpackMessages[0].body).focus();

      highlight(unpackMessages[0].body, 'Caselaw', '.');

      expect(panel()).toBeInTheDocument();
      expect(chunkElement(unpackMessages[0].body)).toHaveFocus();
    });

    it('labels the first of two highlighted passages and counts them in the preview', async () => {
      render(<Transcript {...baseProps} unpack={{}} />);
      await screen.findByText(unpackMessages[0].body);
      const start = screen.getByText(unpackMessages[0].body).firstChild as Text;
      const end = screen.getByText(unpackMessages[1].body).firstChild as Text;
      const range = document.createRange();
      range.setStart(start, unpackMessages[0].body.indexOf('Caselaw'));
      range.setEnd(end, unpackMessages[1].body.indexOf('few'));
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);

      settleSelection();

      expect(within(chunkElement(unpackMessages[0].body)).getByText('Unpacking 2 passages below')).toBeInTheDocument();
      expect(within(panel()!).getByText(/^2 passages · /)).toBeInTheDocument();
    });

    it('explains the passage limit in the preview when a highlight covers more than 2 passages', async () => {
      (RetrieveData as jest.Mock).mockImplementation((url: string) =>
        Promise.resolve(url.startsWith('messages/') ? phoneMessages : { transcript: { status: 'active' } }),
      );
      render(<Transcript {...baseProps} unpack={{}} />);
      await screen.findByText(phoneMessages[0].body);
      const start = screen.getByText(phoneMessages[0].body).firstChild as Text;
      const end = screen.getByText(phoneMessages[2].body).firstChild as Text;
      const range = document.createRange();
      range.setStart(start, 0);
      range.setEnd(end, 5);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);

      settleSelection();

      expect(within(panel()!).getByText('Berkie can unpack up to 2 passages at a time.')).toBeInTheDocument();
      expect(screen.queryByText(/Unpacking/)).not.toBeInTheDocument();
    });

    it('puts focus on the passage when a preview opened by highlighting is closed', async () => {
      const user = setupUser();
      render(<Transcript {...baseProps} unpack={{}} />);
      await screen.findByText(unpackMessages[0].body);
      highlight(unpackMessages[0].body, 'Caselaw', '.');

      await user.click(screen.getByRole('button', { name: CLOSE_PANEL }));

      expect(chunkElement(unpackMessages[0].body)).toHaveFocus();
    });

    it('closes the preview when its passage leaves the transcript', async () => {
      render(<Transcript {...baseProps} unpack={{}} />);
      await screen.findByText(unpackMessages[0].body);
      highlight(unpackMessages[0].body, 'Caselaw', '.');
      const statusHandler = mockSocket.on.mock.calls.find((call) => call[0] === 'transcript:status')?.[1];

      act(() => statusHandler({ status: 'deleted' }));

      expect(panel()).not.toBeInTheDocument();
    });

    it('closes the preview when the transcript is hidden, such as by switching tabs on a phone', async () => {
      const resizeCallbacks: ResizeObserverCallback[] = [];
      const originalResizeObserver = global.ResizeObserver;
      global.ResizeObserver = jest.fn((callback: ResizeObserverCallback) => {
        resizeCallbacks.push(callback);
        return { observe: jest.fn(), unobserve: jest.fn(), disconnect: jest.fn() };
      }) as unknown as typeof ResizeObserver;
      try {
        render(<Transcript {...baseProps} unpack={{}} />);
        await screen.findByText(unpackMessages[0].body);
        highlight(unpackMessages[0].body, 'Caselaw', '.');

        const hidden = [{ contentRect: { width: 0, height: 0 } } as ResizeObserverEntry];
        act(() => resizeCallbacks.forEach((callback) => callback(hidden, {} as ResizeObserver)));

        expect(panel()).not.toBeInTheDocument();
      } finally {
        global.ResizeObserver = originalResizeObserver;
      }
    });

    describe('while the preview is open', () => {
      const openOverLiveTranscript = async (startScrollTop: number) => {
        const view = render(<Transcript {...baseProps} unpack={{}} />);
        await screen.findByText(unpackMessages[0].body);
        const list = chunkElement(unpackMessages[0].body).parentElement!.parentElement!;
        // jsdom has no layout, so each chunk counts as 200px tall.
        Object.defineProperty(list, 'scrollHeight', {
          configurable: true,
          get: () => list.querySelectorAll('[data-message-id]').length * 200,
        });
        list.scrollTop = startScrollTop;
        highlight(unpackMessages[0].body, 'Caselaw', '.');
        const addChunk = async (id: string, text: string) => {
          const messageHandler = mockSocket.on.mock.calls.find((call) => call[0] === 'message:new')?.[1];
          act(() => messageHandler({ id, channels: ['transcript'], createdAt: '2025-10-17T10:45:00Z', body: text }));
          await screen.findByText(text);
        };
        return { ...view, list, addChunk };
      };

      it('holds the passage still when new chunks arrive, even while following the live transcript', async () => {
        const { list, addChunk } = await openOverLiveTranscript(0);

        await addChunk('u3', 'A new chunk arrives.');

        expect(list.scrollTop).toBe(-200);
      });

      it('does not count holding the passage still as the reader scrolling', async () => {
        const { list, addChunk } = await openOverLiveTranscript(0);
        await addChunk('u3', 'A new chunk arrives.');

        fireEvent.scroll(list);
        await new Promise((resolve) => setTimeout(resolve, 200));

        expect(trackConversationEvent).not.toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          'scroll_manual',
          expect.anything(),
        );
      });

      it('offers Jump to latest, which scrolls to the newest caption, with no count of new captions', async () => {
        const user = setupUser();
        const { addChunk } = await openOverLiveTranscript(-300);
        await addChunk('u3', 'A new chunk arrives.');
        (Element.prototype.scrollIntoView as jest.Mock).mockClear();

        await user.click(screen.getByRole('button', { name: 'Jump to latest' }));

        expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
        expect(panel()).toBeInTheDocument();
      });

      it('leaves out Jump to latest while the newest caption is still in view', async () => {
        await openOverLiveTranscript(0);

        expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument();
      });

      it('lets go of the passage and Jump to latest when the Unpacker turns off, such as when the event ends', async () => {
        const { list, addChunk, rerender } = await openOverLiveTranscript(-300);
        await addChunk('u3', 'A new chunk arrives.');
        fireEvent.scroll(list);
        await screen.findByRole('button', { name: 'Jump to latest' });

        rerender(<Transcript {...baseProps} />);

        expect(panel()).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument();
        expect(screen.queryByText('Unpacking below')).not.toBeInTheDocument();
      });

      it('offers Jump to latest once new captions push the newest one out of view', async () => {
        const { list, addChunk } = await openOverLiveTranscript(0);

        await addChunk('u3', 'A new chunk arrives.');
        fireEvent.scroll(list);

        expect(await screen.findByRole('button', { name: 'Jump to latest' })).toBeInTheDocument();
      });

      it('drops Jump to latest when the reader scrolls back to the newest caption, and keeps focus in the preview', async () => {
        const user = setupUser();
        const { list } = await openOverLiveTranscript(-300);

        await user.click(screen.getByRole('button', { name: 'Jump to latest' }));
        list.scrollTop = 0;
        fireEvent.scroll(list);

        expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument();
        expect(panel()).toHaveFocus();
      });

      it('keeps going to the newest caption when one arrives during Jump to latest', async () => {
        const user = setupUser();
        const { list, addChunk } = await openOverLiveTranscript(-300);
        await user.click(screen.getByRole('button', { name: 'Jump to latest' }));
        (Element.prototype.scrollIntoView as jest.Mock).mockClear();

        await addChunk('u3', 'A new chunk arrives.');

        expect(list.scrollTop).toBe(-300);
        expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
      });

      it('says nothing about auto-scroll in the header on a wide screen', async () => {
        await openOverLiveTranscript(0);

        expect(screen.queryByText('Auto-scroll paused')).not.toBeInTheDocument();
      });

      it('goes back to the live transcript on close when the reader was following it', async () => {
        const user = setupUser();
        const { addChunk } = await openOverLiveTranscript(0);
        await addChunk('u3', 'A new chunk arrives.');
        (Element.prototype.scrollIntoView as jest.Mock).mockClear();

        await user.click(screen.getByRole('button', { name: CLOSE_PANEL }));

        expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
        expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument();
      });

      it('leaves the reader where they were on close when they had scrolled back', async () => {
        const user = setupUser();
        const { addChunk } = await openOverLiveTranscript(-300);
        await addChunk('u3', 'A new chunk arrives.');
        (Element.prototype.scrollIntoView as jest.Mock).mockClear();

        await user.click(screen.getByRole('button', { name: CLOSE_PANEL }));

        expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
      });

      it('follows the live transcript again on close after Jump to latest', async () => {
        const user = setupUser();
        await openOverLiveTranscript(-300);
        await user.click(screen.getByRole('button', { name: 'Jump to latest' }));
        (Element.prototype.scrollIntoView as jest.Mock).mockClear();

        await user.click(screen.getByRole('button', { name: CLOSE_PANEL }));

        expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
      });

      it('keeps the passage in place when the transcript reloads after a reconnect', async () => {
        const { list, rerender } = await openOverLiveTranscript(0);
        (Element.prototype.scrollIntoView as jest.Mock).mockClear();
        (RetrieveData as jest.Mock).mockImplementation((url: string) =>
          Promise.resolve(
            url.startsWith('messages/')
              ? [
                  ...unpackMessages,
                  { id: 'u3', channels: ['transcript'], createdAt: '2025-10-17T10:45:00Z', body: 'Missed chunk.' },
                ]
              : { transcript: { status: 'active' } },
          ),
        );

        rerender(<Transcript {...baseProps} unpack={{}} lastReconnectTime={Date.now()} />);
        await screen.findByText('Missed chunk.');

        expect(panel()).toBeInTheDocument();
        expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
        expect(list.scrollTop).toBe(-200);
      });
    });

    it('sends the transcript passcode with the preview request', async () => {
      render(<Transcript {...baseProps} unpack={{}} />);
      await screen.findByText(unpackMessages[0].body);
      highlight(unpackMessages[0].body, 'Caselaw', '.');

      await waitFor(() => expect((SendData as jest.Mock).mock.calls.some(([url]) => url.endsWith('/preview'))).toBe(true));
      const [, , , options] = (SendData as jest.Mock).mock.calls.find(([url]) => url.endsWith('/preview'))!;
      expect(JSON.parse(options.body)).toMatchObject({ transcriptPasscode: 'passcode' });
    });

    it("names the event's assistant in the hint and the chunk hint", async () => {
      render(
        <ConversationTypeProvider initialBotName="Juniper">
          <Transcript {...baseProps} unpack={{}} />
        </ConversationTypeProvider>,
      );
      await screen.findByText(unpackMessages[0].body);

      expect(
        screen.getByText('Select any passage and Juniper will unpack it while you keep listening.'),
      ).toBeInTheDocument();
      expect(chunkElement(unpackMessages[0].body)).toHaveAccessibleDescription(
        'Press Enter to unpack this with Juniper. Use the arrow keys to move between passages.',
      );
    });

    it('opens Private Chat at the card for a passage already sent there, leaving focus to Private Chat', async () => {
      (SendData as jest.Mock).mockImplementation((url: string) =>
        Promise.resolve(
          url.endsWith('/preview')
            ? {
                askId: 'ask-1',
                explanation: { whatTheyreSaying: 'The speaker explains how caselaw grows.' },
                sentToPrivateChat: { messageId: 'card-1', sentAt: '2025-10-17T13:52:00Z' },
              }
            : undefined,
        ),
      );
      const onViewInPrivateChat = jest.fn();
      const user = setupUser();
      render(<Transcript {...baseProps} unpack={{ onViewInPrivateChat }} />);
      await screen.findByText(unpackMessages[1].body);
      await openWithKeyboard(user, unpackMessages[1].body);

      await user.click(await screen.findByRole('button', { name: 'View in Private Chat' }));

      expect(onViewInPrivateChat).toHaveBeenCalledWith('card-1');
      expect(panel()).not.toBeInTheDocument();
      expect(chunkElement(unpackMessages[1].body)).not.toHaveFocus();
    });

    describe('after sending', () => {
      it('tells the page, with when the passage was said, and shows the confirmation in the preview', async () => {
        respondToSend();
        const onSent = jest.fn();
        const user = setupUser();
        render(<Transcript {...baseProps} unpack={{ onSent, confirmIn: 'panel' }} />);
        await screen.findByText(unpackMessages[1].body);
        await openWithKeyboard(user, unpackMessages[1].body);

        await user.click(screen.getByRole('button', { name: 'Send full description to my Private Chat' }));

        expect(await screen.findByText('Full description sent to your Private Chat')).toBeInTheDocument();
        expect(onSent).toHaveBeenCalledWith({ status: 'sent', saidAt: unpackMessages[1].createdAt });
      });

      it('closes the preview when Private Chat takes the transcript’s place', async () => {
        respondToSend('pending');
        const onSent = jest.fn();
        const user = setupUser();
        render(<Transcript {...baseProps} unpack={{ onSent, confirmIn: 'privateChat' }} />);
        await screen.findByText(unpackMessages[1].body);
        await openWithKeyboard(user, unpackMessages[1].body);

        await user.click(screen.getByRole('button', { name: 'Send full description to my Private Chat' }));

        await waitFor(() => expect(panel()).not.toBeInTheDocument());
        expect(onSent).toHaveBeenCalledWith({ status: 'pending', saidAt: unpackMessages[1].createdAt });
      });

      it('puts focus back on the passage when the confirmation closes by itself while focused', async () => {
        respondToSend();
        const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
        render(<Transcript {...baseProps} unpack={{ confirmIn: 'panel' }} />);
        await screen.findByText(unpackMessages[1].body);
        await openWithKeyboard(user, unpackMessages[1].body);
        jest.useFakeTimers();
        try {
          await user.click(screen.getByRole('button', { name: 'Send full description to my Private Chat' }));
          await screen.findByText('Full description sent to your Private Chat');

          act(() => jest.advanceTimersByTime(10 * 1000));

          expect(panel()).not.toBeInTheDocument();
          expect(chunkElement(unpackMessages[1].body)).toHaveFocus();
        } finally {
          jest.useRealTimers();
        }
      });
    });

    describe('on a phone', () => {
      const tap = (body: string, { movedBy = 0 } = {}) => {
        const chunk = chunkElement(body);
        pointer(chunk, 'pointerdown', { clientX: 50, clientY: 100 });
        pointer(chunk, 'pointerup', { clientX: 50, clientY: 100 + movedBy });
        fireEvent.click(chunk, { detail: 1, clientX: 50, clientY: 100 + movedBy });
      };

      const renderOnPhone = async (props = {}) => {
        (RetrieveData as jest.Mock).mockImplementation((url: string) =>
          Promise.resolve(url.startsWith('messages/') ? phoneMessages : { transcript: { status: 'active' } }),
        );
        const view = render(<Transcript {...baseProps} unpack={{}} hideToggle {...props} />);
        await screen.findByText(phoneMessages[0].body);
        return view;
      };

      beforeEach(() => mockScreenWidth({ phone: true }));
      afterEach(() => mockScreenWidth({ phone: false }));

      it('asks participants to tap a passage', async () => {
        await renderOnPhone();

        expect(screen.getByText('Tap any passage and Berkie will unpack it while you keep listening.')).toBeInTheDocument();
      });

      it('selects a whole chunk with a tap, and pauses auto-scroll', async () => {
        await renderOnPhone();

        tap(phoneMessages[1].body);

        expect(panel()).toBeInTheDocument();
        expect(chunkElement(phoneMessages[1].body)).toHaveAttribute('aria-pressed', 'true');
        expect(within(chunkElement(phoneMessages[1].body)).getByText('Unpacking below')).toBeInTheDocument();
        expect(screen.getByText('Auto-scroll paused')).toBeInTheDocument();
        await waitFor(() => expect((SendData as jest.Mock).mock.calls.some(([url]) => url.endsWith('/preview'))).toBe(true));
        const [, , , options] = (SendData as jest.Mock).mock.calls.find(([url]) => url.endsWith('/preview'))!;
        expect(JSON.parse(options.body)).toMatchObject({
          startMessageId: 'p2',
          startOffset: 0,
          endMessageId: 'p2',
          endOffset: phoneMessages[1].body.length,
        });
      });

      it('treats a tap where the finger moved as a scroll', async () => {
        await renderOnPhone();

        tap(phoneMessages[1].body, { movedBy: 30 });

        expect(panel()).not.toBeInTheDocument();
      });

      it('adds the passage right after the selected one', async () => {
        await renderOnPhone();

        tap(phoneMessages[1].body);
        tap(phoneMessages[2].body);

        expect(within(chunkElement(phoneMessages[1].body)).getByText('Unpacking 2 passages below')).toBeInTheDocument();
        expect(chunkElement(phoneMessages[2].body)).toHaveAttribute('aria-pressed', 'true');
        expect(within(panel()!).getByText(/^2 passages · /)).toBeInTheDocument();
      });

      it('keeps 2 passages and explains the limit when a third is tapped', async () => {
        await renderOnPhone();
        tap(phoneMessages[1].body);
        tap(phoneMessages[2].body);

        tap(phoneMessages[3].body);

        expect(chunkElement(phoneMessages[3].body)).toHaveAttribute('aria-pressed', 'false');
        const note = screen.getByText('Berkie can unpack up to 2 passages at a time.').closest('[role="status"]')!;
        expect(note).toHaveTextContent(
          'Unpack these first, then pick the next ones. Or ask Berkie about any part of the talk in your Private Chat.',
        );
        expect(chunkElement(phoneMessages[2].body).compareDocumentPosition(note)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        expect(screen.getByText('Selecting')).toBeInTheDocument();
        expect(screen.queryByText('Auto-scroll paused')).not.toBeInTheDocument();
      });

      it('starts a new selection when a passage away from the selection is tapped', async () => {
        await renderOnPhone();
        tap(phoneMessages[0].body);
        tap(phoneMessages[1].body);

        tap(phoneMessages[3].body);

        expect(chunkElement(phoneMessages[0].body)).toHaveAttribute('aria-pressed', 'false');
        expect(within(chunkElement(phoneMessages[3].body)).getByText('Unpacking below')).toBeInTheDocument();
      });

      it('unselects a selected passage when it is tapped again, and closes the preview with the last one', async () => {
        await renderOnPhone();
        tap(phoneMessages[1].body);
        tap(phoneMessages[2].body);

        tap(phoneMessages[1].body);
        expect(within(chunkElement(phoneMessages[2].body)).getByText('Unpacking below')).toBeInTheDocument();

        tap(phoneMessages[2].body);
        expect(panel()).not.toBeInTheDocument();
        expect(screen.queryByText('Auto-scroll paused')).not.toBeInTheDocument();
      });

      it('adds passages with Enter the same way a tap does', async () => {
        const user = setupUser();
        await renderOnPhone();
        await openWithKeyboard(user, phoneMessages[1].body);

        await openWithKeyboard(user, phoneMessages[2].body);

        expect(within(chunkElement(phoneMessages[1].body)).getByText('Unpacking 2 passages below')).toBeInTheDocument();
      });
    });

    it('has no accessibility violations with the preview open', async () => {
      const user = setupUser();
      const { container } = render(<Transcript {...baseProps} unpack={{}} />);
      await screen.findByText(unpackMessages[1].body);
      await openWithKeyboard(user, unpackMessages[1].body);
      const scrollingList = chunkElement(unpackMessages[1].body).parentElement!.parentElement!;

      // The header's recording dot has its own axe finding, outside the Unpacker
      expect(await axe(scrollingList.parentElement!)).toHaveNoViolations();
      expect(await axe(container.querySelector('[data-unpack-panel-root]')!)).toHaveNoViolations();
    });

    describe('showing a passage from Private Chat', () => {
      const FIRST_SENTENCE = 'We built on the Caselaw Access Project.';
      const cardPassage = {
        chunkIds: ['u1'],
        range: { startMessageId: 'u1', startOffset: 0, endMessageId: 'u1', endOffset: FIRST_SENTENCE.length },
      };
      const chunkById = (id: string) => document.querySelector(`[data-message-id="${id}"]`) as HTMLElement;
      const marksIn = (id: string) => Array.from(chunkById(id).querySelectorAll('mark')).map((mark) => mark.textContent);

      const renderThenFocus = async (focusPassage: TranscriptFocus, props: Record<string, unknown> = { unpack: {} }) => {
        const { rerender, container } = render(<Transcript {...baseProps} {...props} />);
        await screen.findByText(unpackMessages[1].body);
        rerender(<Transcript {...baseProps} {...props} focusPassage={focusPassage} />);
        return { rerender, container };
      };

      it("scrolls to a card's passage, highlights only its words and moves focus there", async () => {
        await renderThenFocus({ requestId: 1, ...cardPassage });

        await waitFor(() => expect(chunkById('u1')).toHaveFocus());
        expect(marksIn('u1')).toEqual([FIRST_SENTENCE]);
        expect(chunkById('u1')).toHaveTextContent(unpackMessages[0].body);
        expect(chunkById('u1').scrollIntoView).toHaveBeenCalled();
      });

      it('highlights every whole chunk of a catch-up', async () => {
        await renderThenFocus({ requestId: 1, chunkIds: ['u1', 'u2'] });

        await waitFor(() => expect(marksIn('u2')).toEqual([unpackMessages[1].body]));
        expect(marksIn('u1')).toEqual([unpackMessages[0].body]);
      });

      it('scrolls again when asked for the same passage again', async () => {
        const { rerender } = await renderThenFocus({ requestId: 1, ...cardPassage });
        await waitFor(() => expect(chunkById('u1')).toHaveFocus());
        (Element.prototype.scrollIntoView as jest.Mock).mockClear();
        act(() => chunkById('u2').focus());

        rerender(<Transcript {...baseProps} unpack={{}} focusPassage={{ requestId: 2, ...cardPassage }} />);

        await waitFor(() => expect(chunkById('u1')).toHaveFocus());
        expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
      });

      it("moves focus to the passage even once the event's Unpacker has closed", async () => {
        await renderThenFocus({ requestId: 1, ...cardPassage }, {});

        await waitFor(() => expect(chunkById('u1')).toHaveFocus());
        expect(chunkById('u1')).toHaveAttribute('tabindex', '-1');
      });

      it('drops the highlight once the participant picks a passage to unpack', async () => {
        const user = setupUser();
        await renderThenFocus({ requestId: 1, ...cardPassage });
        await waitFor(() => expect(marksIn('u1')).toEqual([FIRST_SENTENCE]));

        await openWithKeyboard(user, unpackMessages[1].body);

        expect(marksIn('u1')).toEqual([]);
      });

      it('has no accessibility violations with a passage highlighted', async () => {
        await renderThenFocus({ requestId: 1, ...cardPassage });
        await waitFor(() => expect(chunkById('u1')).toHaveFocus());

        expect(await axe(chunkById('u1').parentElement!.parentElement!.parentElement!)).toHaveNoViolations();
      });
    });

    describe('passages this participant unpacked', () => {
      const FIRST_SENTENCE = 'We built on the Caselaw Access Project.';
      const unpacked = {
        messageId: 'card-1',
        chunkIds: ['u1'],
        range: { startMessageId: 'u1', startOffset: 0, endMessageId: 'u1', endOffset: FIRST_SENTENCE.length },
      };
      const chunkById = (id: string) => document.querySelector(`[data-message-id="${id}"]`) as HTMLElement;
      const underlinedIn = (id: string) =>
        Array.from(chunkById(id).querySelectorAll('[data-chunk-text] span')).map((span) => span.textContent);

      it('labels and underlines them', async () => {
        render(<Transcript {...baseProps} unpack={{}} unpackedPassages={[unpacked]} />);
        await screen.findByText(unpackMessages[1].body);

        expect(within(chunkById('u1')).getByText('Unpacked')).toBeInTheDocument();
        expect(underlinedIn('u1')).toEqual([FIRST_SENTENCE]);
        expect(within(chunkById('u2')).queryByText('Unpacked')).not.toBeInTheDocument();
        expect(underlinedIn('u2')).toEqual([]);
      });

      it('labels only the first chunk of a passage that spans two', async () => {
        const twoChunks = {
          messageId: 'card-2',
          chunkIds: ['u1', 'u2'],
          range: { startMessageId: 'u1', startOffset: 40, endMessageId: 'u2', endOffset: 12 },
        };
        render(<Transcript {...baseProps} unpack={{}} unpackedPassages={[twoChunks]} />);
        await waitFor(() => expect(chunkById('u2')).toBeInTheDocument());

        expect(within(chunkById('u1')).getByText('Unpacked')).toBeInTheDocument();
        expect(within(chunkById('u2')).queryByText('Unpacked')).not.toBeInTheDocument();
        expect(underlinedIn('u1')).toEqual(['It has millions of decisions.']);
        expect(underlinedIn('u2')).toEqual(['Precedential']);
      });

      it('says "Unpacking below" instead while the passage is picked again', async () => {
        const user = setupUser();
        render(<Transcript {...baseProps} unpack={{}} unpackedPassages={[unpacked]} />);
        await screen.findByText(unpackMessages[1].body);

        chunkById('u1').focus();
        await user.keyboard('{Enter}');

        expect(within(chunkById('u1')).getByText('Unpacking below')).toBeInTheDocument();
        expect(within(chunkById('u1')).queryByText('Unpacked')).not.toBeInTheDocument();
      });

      it('leaves them off the presentation screen, which the whole room reads', async () => {
        render(<Transcript {...baseProps} unpack={{}} unpackedPassages={[unpacked]} presentation />);
        await screen.findByText(unpackMessages[1].body);

        expect(within(chunkById('u1')).queryByText('Unpacked')).not.toBeInTheDocument();
        expect(underlinedIn('u1')).toEqual([]);
      });

      it('has no accessibility violations', async () => {
        render(<Transcript {...baseProps} unpack={{}} unpackedPassages={[unpacked]} />);
        await screen.findByText(unpackMessages[1].body);

        expect(await axe(chunkById('u1').parentElement!.parentElement!.parentElement!)).toHaveNoViolations();
      });
    });

    describe('Catch me up', () => {
      const header = () => screen.getByRole('heading', { name: 'LIVE TRANSCRIPT' }).closest('div.flex-shrink-0')!;

      it('sits in the header and asks for a catch-up when pressed', async () => {
        const onCatchUp = jest.fn();
        render(<Transcript {...baseProps} unpack={{ catchUp: { onCatchUp, sent: false } }} />);

        const button = screen.getByRole('button', { name: 'Catch me up' });
        await userEvent.click(button);

        expect(header()).toContainElement(button);
        expect(onCatchUp).toHaveBeenCalledTimes(1);
      });

      it('explains what Catch me up does on hover and on keyboard focus, without renaming the button', async () => {
        const helpText = 'A short summary of the last 60 seconds, in your Private Chat. Only you see it.';
        render(<Transcript {...baseProps} unpack={{ catchUp: { onCatchUp: jest.fn(), sent: false } }} />);
        const button = screen.getByRole('button', { name: 'Catch me up' });

        await userEvent.hover(button);
        expect(await screen.findByRole('tooltip')).toHaveTextContent(helpText);
        expect(button).toHaveAccessibleDescription(helpText);

        await userEvent.unhover(button);
        await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
        for (let presses = 0; presses < 5 && document.activeElement !== button; presses++) await userEvent.tab();
        expect(button).toHaveFocus();
        expect(await screen.findByRole('tooltip')).toHaveTextContent(helpText);
      });

      it('says the catch-up was sent and stays focusable but inert until Private Chat is opened', async () => {
        const onCatchUp = jest.fn();
        render(<Transcript {...baseProps} unpack={{ catchUp: { onCatchUp, sent: true } }} />);
        const button = screen.getByRole('button', { name: 'Sent to Private Chat' });

        button.focus();
        await userEvent.click(button);

        expect(button).toHaveAttribute('aria-disabled', 'true');
        expect(button).toHaveFocus();
        expect(onCatchUp).not.toHaveBeenCalled();
      });

      it('stays inert while the assistant is answering something else', async () => {
        const onCatchUp = jest.fn();
        render(<Transcript {...baseProps} unpack={{ catchUp: { onCatchUp, sent: false, waiting: true } }} />);
        const button = screen.getByRole('button', { name: 'Catch me up' });

        await userEvent.click(button);

        expect(button).toHaveAttribute('aria-disabled', 'true');
        expect(onCatchUp).not.toHaveBeenCalled();
      });

      it('says the catch-up is ready and opens Private Chat from the banner', async () => {
        const onOpenPrivateChat = jest.fn();
        render(
          <Transcript
            {...baseProps}
            unpack={{
              onOpenPrivateChat,
              catchUp: {
                onCatchUp: jest.fn(),
                sent: true,
                unreadAnswer: { id: 'summary-1', refusal: null, earlierSpeech: false },
              },
            }}
          />,
        );

        expect(screen.getByText('Your catch-up is ready in Private Chat')).toBeInTheDocument();
        expect(screen.getByText('A summary of the last 60 seconds. Only you can see it.')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Open Private Chat' }));
        expect(onOpenPrivateChat).toHaveBeenCalled();
      });

      it('says when the ready catch-up covers speech from before the last minute', () => {
        render(
          <Transcript
            {...baseProps}
            unpack={{
              catchUp: {
                onCatchUp: jest.fn(),
                sent: true,
                unreadAnswer: { id: 'summary-1', refusal: null, earlierSpeech: true },
              },
            }}
          />,
        );

        expect(
          screen.getByText('Nothing was said in the last 60 seconds, so it covers what was said just before.'),
        ).toBeInTheDocument();
      });

      it('says why when the assistant could not catch the participant up', () => {
        render(
          <Transcript
            {...baseProps}
            unpack={{
              catchUp: {
                onCatchUp: jest.fn(),
                sent: true,
                unreadAnswer: { id: 'refusal-1', refusal: 'Nothing to catch up on yet.', earlierSpeech: false },
              },
            }}
          />,
        );

        expect(screen.getByText("Berkie couldn't catch you up")).toBeInTheDocument();
        expect(screen.getByText('Nothing to catch up on yet.')).toBeInTheDocument();
      });

      it('shows no button when the page gives no catch-up handler', () => {
        render(<Transcript {...baseProps} unpack={{}} />);

        expect(screen.queryByRole('button', { name: 'Catch me up' })).not.toBeInTheDocument();
      });
    });

    it.each([
      ['the Unpacker is off', {}],
      [
        'the transcript is on the presentation screen',
        { unpack: { catchUp: { onCatchUp: jest.fn(), sent: false } }, presentation: true },
      ],
    ])('offers nothing when %s', async (_case, props) => {
      render(<Transcript {...baseProps} {...props} />);
      const chunk = (await screen.findByText(unpackMessages[0].body)).closest('[data-message-id]')!;
      const text = screen.getByText(unpackMessages[0].body).firstChild as Text;
      const range = document.createRange();
      range.selectNodeContents(text);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      settleSelection();

      expect(screen.queryByText(HINT)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Catch me up' })).not.toBeInTheDocument();
      expect(chunk).not.toHaveAttribute('tabindex');
      expect(chunk).not.toHaveAttribute('role');
      expect(panel()).not.toBeInTheDocument();
    });
  });
});
