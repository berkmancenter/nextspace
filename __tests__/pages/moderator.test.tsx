import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'jest-axe';
import { act } from 'react';
import { useRouter } from 'next/router';
import { io } from 'socket.io-client';
import ModeratorScreen from '../../pages/moderator';
import { Transcript } from '../../components/Transcript';
import { GetChannelPasscode, RetrieveData } from '../../utils';
import { resolveConversationBotName } from '../../utils/Helpers';
import { ConversationTypeProvider, useBotName } from '../../context/ConversationTypeContext';
import { channel } from 'diagnostics_channel';

const CONVERSATION_ID = 'a1b2c3d4e5f6a1b2c3d4e5f6';
const INCOMPLETE_LINK_MESSAGE = 'This link is incomplete. Ask the event organizer for the full link.';

// Mock dependencies
jest.mock('next/router', () => ({
  useRouter: jest.fn(),
}));

jest.mock('socket.io-client', () => ({
  io: jest.fn(),
}));

jest.mock('../../components/Transcript', () => ({
  Transcript: jest.fn(() => <div data-testid="transcript-component" />),
}));

// The transcript's own loading is covered by useTranscriptChunks' tests, like its rendering is by Transcript's.
jest.mock('../../hooks/useTranscriptChunks', () => ({
  useTranscriptChunks: jest.fn(() => ({
    chunks: [],
    historyLoaded: false,
    transcriptActive: false,
    askCounts: {},
    listen: jest.fn(),
  })),
}));

jest.mock('../../utils', () => ({
  Api: {
    get: jest.fn().mockReturnValue({
      SetTokens: jest.fn(),
      GetTokens: jest.fn().mockReturnValue({ access: 'mock-token' }),
      getAccessToken: jest.fn().mockReturnValue('mock-token'),
      GetConfig: jest.fn().mockResolvedValue({ conversationBotName: 'Berkie' }),
    }),
  },
  GetChannelPasscode: jest.fn().mockReturnValue('mock-passcode'),
  RetrieveData: jest.fn(),
  // Loaded on call: requiring the real module inside this factory hits a circular import through utils/Helpers.
  QueryParamsError: (...args: unknown[]) => jest.requireActual('../../utils/ErrorHandler').QueryParamsError(...args),
  emitWithTokenRefresh: jest.fn((socket, event, data, onSuccess) => {
    // Simulate successful emit
    if (onSuccess) onSuccess();
    // Also call socket.emit so existing tests can verify it
    socket.emit(event, data);
  }),
}));

jest.mock('react-scroll', () => ({
  animateScroll: {
    scrollToTop: jest.fn(),
  },
}));

jest.mock('../../utils/Helpers', () => ({
  GetChannelPasscode: (...args: unknown[]) => jest.requireActual('../../utils/Helpers').GetChannelPasscode(...args),
  CheckAuthHeader: jest.fn().mockResolvedValue({ props: {} }),
  createConversationFromData: jest.fn().mockResolvedValue({
    type: { name: 'eventAssistant' },
  }),
  resolveConversationBotName: jest.fn((_conversation, configBotName) => configBotName),
  isFeatureEnabled: (...args: unknown[]) => jest.requireActual('../../utils/Helpers').isFeatureEnabled(...args),
  parseMessageBody: (...args: unknown[]) => jest.requireActual('../../utils/Helpers').parseMessageBody(...args),
}));

// Mock useSessionJoin
const mockUseSessionJoin = jest.fn();
jest.mock('../../hooks/useSessionJoin', () => ({
  useSessionJoin: (...args: any[]) => mockUseSessionJoin(...args),
}));

// Mock SessionManager
jest.mock('../../utils/SessionManager', () => {
  const mockSessionManager = {
    get: jest.fn(() => ({
      restoreSession: jest.fn().mockResolvedValue(true),
      getState: jest.fn().mockReturnValue('authenticated'),
      hasSession: jest.fn().mockReturnValue(true),
      getSessionInfo: jest.fn().mockReturnValue({
        userId: 'moderator-123',
        username: 'ModeratorUser',
      }),
    })),
  };
  return {
    __esModule: true,
    default: mockSessionManager,
  };
});

describe('ModeratorScreen', () => {
  const mockRouter = {
    isReady: true,
    query: {
      conversationId: CONVERSATION_ID,
      channel: ['moderator,nDWq1-bh', 'transcript,MJqaT2ii'],
    },
  };

  const mockSocket = {
    on: jest.fn(),
    off: jest.fn(),
    emit: jest.fn(),
    hasListeners: jest.fn().mockReturnValue(false),
    connected: true,
  };

  const mockMessages = [
    {
      id: '1',
      pseudonym: 'Back Channel Insights Agent',
      createdAt: '2025-10-17T12:00:00Z',
      channels: ['moderator'],
      body: {
        insights: [
          {
            value: 'Test insight',
            source: 'ai',
            recommendations: ['Follow up on this topic.', 'Ask for clarifying questions.'],
          },
        ],
        timestamp: {
          start: '2025-10-17T12:00:00Z',
          end: '2025-10-17T12:05:00Z',
        },
      },
    },
    {
      id: '2',
      pseudonym: 'Back Channel Metrics Agent',
      createdAt: '2025-10-17T12:10:00Z',
      channels: ['moderator'],
      body: {
        metrics: [{ name: 'happiness' }],
        timestamp: {
          start: '2025-10-17T12:10:00Z',
          end: '2025-10-17T12:15:00Z',
        },
      },
    },
    {
      id: '3',
      pseudonym: 'Event Mediator',
      createdAt: '2026-03-13T00:31:29.268Z',
      channels: ['moderator'],
      body: {
        insights: [
          {
            value: 'At least 2 participants are independently reporting they cannot hear the speaker/audio.',
            source: 'ai',
          },
        ],
        timestamp: {
          start: 1773361630922,
          end: 1773361881969,
        },
      },
    },
    {
      id: '4',
      pseudonym: 'Event Mediator',
      createdAt: '2026-03-13T00:35:00.000Z',
      channels: ['moderator'],
      body: {
        insights: [
          {
            value: 'Will slides be shared after the session?',
            source: 'participant',
          },
        ],
        timestamp: {
          start: 1773361630922,
          end: 1773361881969,
        },
      },
    },
  ];

  const socketHandler = (event: string) => mockSocket.on.mock.calls.filter(([name]: [string]) => name === event).at(-1)?.[1];

  const mockConversation = {
    name: 'Test Event',
    active: true,
    features: [{ name: 'moderatorSupport', enabled: true }],
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (useRouter as jest.Mock).mockReturnValue(mockRouter);
    (io as jest.Mock).mockReturnValue(mockSocket);
    (RetrieveData as jest.Mock).mockImplementation((url: string) => {
      if (url.startsWith('conversations/')) return Promise.resolve(mockConversation);
      return Promise.resolve(mockMessages);
    });

    // Default mock implementation for useSessionJoin
    mockUseSessionJoin.mockReturnValue({
      socket: mockSocket,
      pseudonym: 'ModeratorUser',
      userId: 'moderator-123',
      isConnected: true,
      errorMessage: null,
    });
  });

  it('renders the moderator screen with insight and metric messages', async () => {
    await act(async () => {
      render(<ModeratorScreen authType={'user'} />);
    });

    await waitFor(() => {
      expect(screen.getByText('Test insight')).toBeInTheDocument();
      expect(screen.getByText(/The audience is expressing/)).toBeInTheDocument();
      expect(screen.getByText(/happiness/)).toBeInTheDocument();
    });
  });

  it('renders Transcript when transcript passcode exists', async () => {
    await act(async () => {
      render(<ModeratorScreen authType={'user'} />);
    });

    expect(screen.getByTestId('transcript-component')).toBeInTheDocument();
  });

  /* The transcript controls are authorized against the moderator channel's passcode, so the
     page has to hand the component the same passcode it uses for the back channel. */
  describe('transcript passcodes', () => {
    beforeEach(() => {
      // Distinct values per channel, so the assertion catches the two being swapped.
      (GetChannelPasscode as jest.Mock).mockImplementation((channelName: string) => `${channelName}-passcode`);
    });

    /* jest.clearAllMocks() leaves implementations in place, so put the shared single-value
       mock back or every later test sees these per-channel passcodes. */
    afterEach(() => {
      (GetChannelPasscode as jest.Mock).mockImplementation(() => 'mock-passcode');
    });

    it('passes the moderator passcode to Transcript alongside the transcript passcode', async () => {
      await act(async () => {
        render(<ModeratorScreen authType={'user'} />);
      });

      await waitFor(() => {
        expect(Transcript).toHaveBeenCalledWith(
          expect.objectContaining({
            moderatorPasscode: 'moderator-passcode',
            transcriptPasscode: 'transcript-passcode',
            showControls: true,
          }),
          undefined,
        );
      });
    });
  });

  it('displays error when conversation is not found', async () => {
    (RetrieveData as jest.Mock).mockResolvedValue(null);

    await act(async () => {
      render(<ModeratorScreen authType={'user'} />);
    });

    await waitFor(() => {
      expect(document.getElementById('params-error')).toBeInTheDocument();
      expect(screen.getByText('Error')).toBeInTheDocument();
      expect(screen.getByText('Conversation Not Found')).toBeInTheDocument();
    });
  });

  it('shows error message when channel query param is missing', async () => {
    (useRouter as jest.Mock).mockReturnValue({
      ...mockRouter,
      query: {
        conversationId: CONVERSATION_ID,
        channel: null,
      },
    });

    await act(async () => {
      render(<ModeratorScreen authType={'user'} />);
    });

    await waitFor(() => {
      expect(document.getElementById('params-error')).toBeInTheDocument();
      expect(screen.getByText('Error')).toBeInTheDocument();
      expect(screen.getByText(INCOMPLETE_LINK_MESSAGE)).toBeInTheDocument();
      expect(screen.queryByRole('list')).not.toBeInTheDocument();
    });
  });

  it('shows error message when channel query params are invalid', async () => {
    (useRouter as jest.Mock).mockReturnValue({
      ...mockRouter,
      query: {
        conversationId: CONVERSATION_ID,
        channel: 'moderator',
        passcode: null,
      },
    });

    await act(async () => {
      render(<ModeratorScreen authType={'user'} />);
    });

    await waitFor(() => {
      expect(document.getElementById('params-error')).toBeInTheDocument();
      expect(screen.getByText('Error')).toBeInTheDocument();
      expect(screen.getByText(INCOMPLETE_LINK_MESSAGE)).toBeInTheDocument();
      expect(screen.queryByRole('list')).not.toBeInTheDocument();
    });
  });

  it('shows error message when API returns an error', async () => {
    (RetrieveData as jest.Mock).mockResolvedValue({
      error: true,
      message: { message: 'API error' },
    });

    await act(async () => {
      render(<ModeratorScreen authType={'user'} />);
    });

    await waitFor(() => {
      expect(screen.getByText('API error')).toBeInTheDocument();
    });
  });

  it('loads initial moderator messages on page load', async () => {
    await act(async () => {
      render(<ModeratorScreen authType={'user'} />);
    });

    await waitFor(() => {
      expect(RetrieveData).toHaveBeenCalledWith(`messages/${CONVERSATION_ID}?channel=moderator,mock-passcode`, 'mock-token');
    });
  });

  it('emits conversation:join with moderator channel', async () => {
    await act(async () => {
      render(<ModeratorScreen authType={'user'} />);
    });

    await waitFor(() => {
      expect(mockSocket.emit).toHaveBeenCalledWith('conversation:join', {
        conversationId: CONVERSATION_ID,
        token: 'mock-token',
        channel: { name: 'moderator', passcode: 'mock-passcode' },
      });
    });
  });

  it('uses the current token from Api singleton for RetrieveData, not a stale captured value', async () => {
    // Simulate token rotation: the singleton returns a new token after the
    // component has already mounted. The page must read the singleton on every
    // call rather than capturing the value at render time.
    const mockGetTokens = jest
      .fn()
      .mockReturnValueOnce({ access: 'initial-token' }) // first read (useEffect guard)
      .mockReturnValue({ access: 'rotated-token' }); // all subsequent reads

    const { Api: MockApi } = require('../../utils');
    MockApi.get.mockReturnValue({
      SetTokens: jest.fn(),
      GetTokens: mockGetTokens,
      getAccessToken: jest.fn(() => mockGetTokens()?.access ?? ''),
      GetConfig: jest.fn().mockResolvedValue({ conversationBotName: 'Berkie' }),
    });

    await act(async () => {
      render(<ModeratorScreen authType={'user'} />);
    });

    await waitFor(() => {
      // RetrieveData should be called with the current token from the singleton
      // at call time, not a value frozen at render time.
      const retrieveDataCalls = (RetrieveData as jest.Mock).mock.calls;
      expect(retrieveDataCalls.length).toBeGreaterThan(0);
      // Every RetrieveData call should use whatever the singleton returns at
      // that moment — if the token was captured at render the old value
      // ("initial-token") would appear here instead.
      retrieveDataCalls.forEach(([_url, token]) => {
        expect(token).not.toBe('initial-token');
        expect(token).toBe('rotated-token');
      });
    });
  });

  it('uses fresh token from Api singleton when re-fetching after gap-reconnect', async () => {
    const mockGetTokens = jest.fn().mockReturnValue({ access: 'fresh-token-after-reconnect' });
    const { Api: MockApi } = require('../../utils');
    MockApi.get.mockReturnValue({
      SetTokens: jest.fn(),
      GetTokens: mockGetTokens,
      getAccessToken: jest.fn(() => mockGetTokens()?.access ?? ''),
      GetConfig: jest.fn().mockResolvedValue({ conversationBotName: 'Berkie' }),
    });

    // Expose lastReconnectTime as a controllable value
    let triggerReconnect: (time: number) => void;
    const lastReconnectTimeRef = { current: null as number | null };

    mockUseSessionJoin.mockImplementation(() => ({
      socket: mockSocket,
      pseudonym: 'ModeratorUser',
      userId: 'moderator-123',
      isConnected: true,
      errorMessage: null,
      lastReconnectTime: lastReconnectTimeRef.current,
    }));

    const { rerender } = await act(async () => render(<ModeratorScreen authType={'user'} />));

    // Simulate a gap-reconnect by re-rendering with a non-null lastReconnectTime
    lastReconnectTimeRef.current = Date.now();
    mockUseSessionJoin.mockReturnValue({
      socket: mockSocket,
      pseudonym: 'ModeratorUser',
      userId: 'moderator-123',
      isConnected: true,
      errorMessage: null,
      lastReconnectTime: lastReconnectTimeRef.current,
    });

    await act(async () => {
      rerender(<ModeratorScreen authType={'user'} />);
    });

    await waitFor(() => {
      const retrieveDataCalls = (RetrieveData as jest.Mock).mock.calls;
      // At least one call should be the gap-reconnect re-fetch for moderator messages
      const reconnectFetch = retrieveDataCalls.find(
        ([url]) => url.includes(`messages/${CONVERSATION_ID}`) && url.includes('moderator'),
      );
      expect(reconnectFetch).toBeDefined();
      // It must use the current token from the singleton, not a stale string
      expect(reconnectFetch![1]).toBe('fresh-token-after-reconnect');
    });
  });

  it('renders insights from Event Mediator pseudonym correctly', async () => {
    await act(async () => {
      render(<ModeratorScreen authType={'user'} />);
    });

    await waitFor(() => {
      expect(screen.getByText(/At least 2 participants are independently reporting/)).toBeInTheDocument();
    });
  });

  it('logs unknown message formats to console instead of displaying them', async () => {
    const consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();

    const messagesWithUnknown = [
      ...mockMessages,
      {
        id: '4',
        pseudonym: 'Unknown Agent',
        createdAt: '2026-03-13T01:00:00Z',
        channels: ['moderator'],
        body: {
          // Has insights property to pass the filter, but it's not an array
          // This will cause it to fail the Array.isArray check in renderMessageBody
          insights: 'not an array',
          timestamp: {
            start: 1773361630922,
            end: 1773361881969,
          },
        },
      },
    ];

    (RetrieveData as jest.Mock).mockResolvedValue(messagesWithUnknown);

    await act(async () => {
      render(<ModeratorScreen authType={'user'} />);
    });

    await waitFor(() => {
      // Check that console.log was called with the unknown message
      const unknownMessageCalls = consoleLogSpy.mock.calls.filter((call) => call[0] === 'Unknown message format:');
      expect(unknownMessageCalls.length).toBeGreaterThan(0);
      expect(unknownMessageCalls[0][1]).toMatchObject({
        id: '4',
        pseudonym: 'Unknown Agent',
      });

      // Ensure "Unknown message format" text is NOT displayed in the UI
      expect(screen.queryByText('Unknown message format')).not.toBeInTheDocument();
    });

    consoleLogSpy.mockRestore();
  });

  it('handles insights based on body structure rather than pseudonym', async () => {
    // Test that insights are displayed regardless of the pseudonym name
    const customInsightsMessage = [
      {
        id: '5',
        pseudonym: 'Custom Insight Agent',
        createdAt: '2026-03-13T02:00:00Z',
        channels: ['moderator'],
        body: {
          insights: [{ value: 'Custom insight from non-standard agent' }],
          timestamp: {
            start: 1773361630922,
            end: 1773361881969,
          },
        },
      },
    ];

    (RetrieveData as jest.Mock).mockResolvedValue(customInsightsMessage);

    await act(async () => {
      render(<ModeratorScreen authType={'user'} />);
    });

    await waitFor(() => {
      expect(screen.getByText('Custom insight from non-standard agent')).toBeInTheDocument();
    });
  });

  it('logs messages with metrics property that is not an array', async () => {
    const consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();

    const messagesWithInvalidMetrics = [
      {
        id: '6',
        pseudonym: 'Invalid Metrics Agent',
        createdAt: '2026-03-13T03:00:00Z',
        channels: ['moderator'],
        body: {
          metrics: 'not an array',
          timestamp: {
            start: 1773361630922,
            end: 1773361881969,
          },
        },
      },
    ];

    (RetrieveData as jest.Mock).mockResolvedValue(messagesWithInvalidMetrics);

    await act(async () => {
      render(<ModeratorScreen authType={'user'} />);
    });

    await waitFor(() => {
      const unknownMessageCalls = consoleLogSpy.mock.calls.filter((call) => call[0] === 'Unknown message format:');
      expect(unknownMessageCalls.length).toBeGreaterThan(0);
      expect(unknownMessageCalls[0][1]).toMatchObject({
        id: '6',
        pseudonym: 'Invalid Metrics Agent',
      });
    });

    consoleLogSpy.mockRestore();
  });

  describe('moderatorSupport feature flag', () => {
    it('shows disabled notice when conversation is active and moderatorSupport feature is absent', async () => {
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) return Promise.resolve({ name: 'Test Event', active: true, features: [] });
        return Promise.resolve([]);
      });

      await act(async () => {
        render(<ModeratorScreen authType={'user'} />);
      });

      await waitFor(() => {
        expect(screen.getByText(/Moderator question submission is not enabled/)).toBeInTheDocument();
      });
    });

    it('shows disabled notice when moderatorSupport feature exists but is disabled', async () => {
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/'))
          return Promise.resolve({
            name: 'Test Event',
            active: true,
            features: [{ name: 'moderatorSupport', enabled: false }],
          });
        return Promise.resolve([]);
      });

      await act(async () => {
        render(<ModeratorScreen authType={'user'} />);
      });

      await waitFor(() => {
        expect(screen.getByText(/Moderator question submission is not enabled/)).toBeInTheDocument();
      });
    });

    it('does not show disabled notice when moderatorSupport feature is enabled', async () => {
      await act(async () => {
        render(<ModeratorScreen authType={'user'} />);
      });

      await waitFor(() => {
        expect(screen.queryByText(/Moderator question submission is not enabled/)).not.toBeInTheDocument();
      });
    });

    it("does not show 'No messages yet' when moderatorSupport is disabled", async () => {
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) return Promise.resolve({ name: 'Test Event', active: true, features: [] });
        return Promise.resolve([]);
      });

      await act(async () => {
        render(<ModeratorScreen authType={'user'} />);
      });

      await waitFor(() => {
        expect(screen.queryByText('No messages yet.')).not.toBeInTheDocument();
      });
    });

    it("shows 'No messages yet' when moderatorSupport is enabled and there are no messages", async () => {
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) return Promise.resolve(mockConversation);
        return Promise.resolve([]);
      });

      await act(async () => {
        render(<ModeratorScreen authType={'user'} />);
      });

      await waitFor(() => {
        expect(screen.getByText('No messages yet.')).toBeInTheDocument();
      });
    });

    it('does not show disabled notice when conversation is inactive, even if moderatorSupport is absent', async () => {
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) return Promise.resolve({ name: 'Test Event', active: false, features: [] });
        return Promise.resolve(mockMessages);
      });

      await act(async () => {
        render(<ModeratorScreen authType={'user'} />);
      });

      await waitFor(() => {
        expect(screen.queryByText(/Moderator question submission is not enabled/)).not.toBeInTheDocument();
      });
    });
  });

  it('renders AI Insight badge for insights with source: ai', async () => {
    await act(async () => {
      render(<ModeratorScreen authType={'user'} />);
    });

    await waitFor(() => {
      expect(screen.getAllByText('AI Insight').length).toBeGreaterThan(0);
    });
  });

  it('renders Question badge for insights with source: participant', async () => {
    await act(async () => {
      render(<ModeratorScreen authType={'user'} />);
    });

    await waitFor(() => {
      expect(screen.getByText('Question')).toBeInTheDocument();
      expect(screen.getByText('Will slides be shared after the session?')).toBeInTheDocument();
    });
  });

  it('renders Reaction badge for metric messages', async () => {
    await act(async () => {
      render(<ModeratorScreen authType={'user'} />);
    });

    await waitFor(() => {
      expect(screen.getByText('Reaction')).toBeInTheDocument();
    });
  });

  it('renders Suggested Actions section when recommendations are present', async () => {
    await act(async () => {
      render(<ModeratorScreen authType={'user'} />);
    });

    await waitFor(() => {
      expect(screen.getByText(/Suggested Actions/)).toBeInTheDocument();
      expect(screen.getByText('Follow up on this topic.')).toBeInTheDocument();
      expect(screen.getByText('Ask for clarifying questions.')).toBeInTheDocument();
    });
  });

  it('does not render Suggested Actions section when recommendations are absent', async () => {
    await act(async () => {
      render(<ModeratorScreen authType={'user'} />);
    });

    await waitFor(() => {
      expect(screen.getByText('Will slides be shared after the session?')).toBeInTheDocument();
    });

    // The participant question has no recommendations — only one Suggested Actions block should exist
    expect(screen.getAllByText(/Suggested Actions/)).toHaveLength(1);
  });

  it('has no accessibility violations in the loaded state', async () => {
    const { container } = await act(async () => render(<ModeratorScreen authType={'user'} />));

    await waitFor(() => expect(screen.getByText('Test insight')).toBeInTheDocument());

    expect(await axe(container)).toHaveNoViolations();
  });

  it('logs messages with preset but no text property', async () => {
    const consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();

    const messagesWithPartialPreset = [
      {
        id: '7',
        pseudonym: 'Partial Preset Agent',
        createdAt: '2026-03-13T04:00:00Z',
        channels: ['moderator'],
        body: {
          // Has insights to pass the filter
          insights: {},
          preset: true,
          // Missing text property
          timestamp: {
            start: 1773361630922,
            end: 1773361881969,
          },
        },
      },
    ];

    (RetrieveData as jest.Mock).mockResolvedValue(messagesWithPartialPreset);

    await act(async () => {
      render(<ModeratorScreen authType={'user'} />);
    });

    await waitFor(() => {
      const unknownMessageCalls = consoleLogSpy.mock.calls.filter((call) => call[0] === 'Unknown message format:');
      expect(unknownMessageCalls.length).toBeGreaterThan(0);
      expect(unknownMessageCalls[0][1]).toMatchObject({
        id: '7',
        pseudonym: 'Partial Preset Agent',
      });
    });

    consoleLogSpy.mockRestore();
  });

  describe('questionResults messages', () => {
    const warmUpQuestionResultsMessage = {
      id: '8',
      pseudonym: 'Moderator Notifier',
      createdAt: '2026-03-13T05:00:00Z',
      channels: ['moderator'],
      body: {
        type: 'questionResults',
        questionResults: {
          questionType: 'warmUpQuestion',
          question: 'What brings you here today?',
          format: 'text',
          results: [
            { label: 'Curiosity about the topic', count: 3, examples: ['mostly curiosity'] },
            { label: 'Came via social connection', count: 1 },
          ],
        },
        timestamp: {
          start: 1773361630922,
          end: 1773361881969,
        },
      },
    };

    it('renders a Warm-up Results badge, the question, and each result with its count', async () => {
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) return Promise.resolve(mockConversation);
        return Promise.resolve([warmUpQuestionResultsMessage]);
      });

      await act(async () => {
        render(<ModeratorScreen authType={'user'} />);
      });

      await waitFor(() => {
        expect(screen.getByText('Warm-up Results')).toBeInTheDocument();
        expect(screen.getByText('What brings you here today?')).toBeInTheDocument();
        expect(screen.getByText('Curiosity about the topic')).toBeInTheDocument();
        expect(screen.getByText('3 (75%)')).toBeInTheDocument();
        expect(screen.getByText('Came via social connection')).toBeInTheDocument();
        expect(screen.getByText('1 (25%)')).toBeInTheDocument();
      });
    });

    it('never shows example quotes for warm-up results, even when the message includes them', async () => {
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) return Promise.resolve(mockConversation);
        return Promise.resolve([warmUpQuestionResultsMessage]);
      });

      await act(async () => {
        render(<ModeratorScreen authType={'user'} />);
      });

      await waitFor(() => screen.getByText('Curiosity about the topic'));
      expect(screen.queryByText('“mostly curiosity”')).not.toBeInTheDocument();
    });

    it('shows example quotes for a non-warm-up question type', async () => {
      const pollQuestionResultsMessage = {
        ...warmUpQuestionResultsMessage,
        id: '11',
        body: {
          ...warmUpQuestionResultsMessage.body,
          questionResults: {
            ...warmUpQuestionResultsMessage.body.questionResults,
            questionType: 'eventPoll',
          },
        },
      };
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) return Promise.resolve(mockConversation);
        return Promise.resolve([pollQuestionResultsMessage]);
      });

      await act(async () => {
        render(<ModeratorScreen authType={'user'} />);
      });

      await waitFor(() => {
        expect(screen.getByText('“mostly curiosity”')).toBeInTheDocument();
      });
    });

    it('renders a generic Question Results badge for a non-warmUpQuestion type', async () => {
      const pollQuestionResultsMessage = {
        ...warmUpQuestionResultsMessage,
        id: '9',
        body: {
          ...warmUpQuestionResultsMessage.body,
          questionResults: {
            ...warmUpQuestionResultsMessage.body.questionResults,
            questionType: 'eventPoll',
          },
        },
      };
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) return Promise.resolve(mockConversation);
        return Promise.resolve([pollQuestionResultsMessage]);
      });

      await act(async () => {
        render(<ModeratorScreen authType={'user'} />);
      });

      await waitFor(() => {
        expect(screen.getByText('Question Results')).toBeInTheDocument();
        expect(screen.queryByText('Warm-up Results')).not.toBeInTheDocument();
      });
    });

    it('renders singleChoice results without an examples list', async () => {
      const singleChoiceMessage = {
        ...warmUpQuestionResultsMessage,
        id: '10',
        body: {
          ...warmUpQuestionResultsMessage.body,
          questionResults: {
            questionType: 'warmUpQuestion',
            question: 'Have you attended one of these before?',
            format: 'singleChoice',
            results: [
              { label: 'Yes', count: 2 },
              { label: 'No', count: 1 },
            ],
          },
        },
      };
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) return Promise.resolve(mockConversation);
        return Promise.resolve([singleChoiceMessage]);
      });

      await act(async () => {
        render(<ModeratorScreen authType={'user'} />);
      });

      await waitFor(() => {
        expect(screen.getByText('Have you attended one of these before?')).toBeInTheDocument();
        expect(screen.getByText('Yes')).toBeInTheDocument();
        expect(screen.getByText('2 (67%)')).toBeInTheDocument();
        expect(screen.getByText('No')).toBeInTheDocument();
        expect(screen.getByText('1 (33%)')).toBeInTheDocument();
      });
    });
  });

  describe('shared bot name context', () => {
    function BotNameProbe() {
      return <div data-testid="bot-name-probe">{useBotName()}</div>;
    }

    it("sets the shared bot name to the event's resolved bot name, not the 'Berkie' default", async () => {
      (resolveConversationBotName as jest.Mock).mockImplementationOnce(() => 'CustomBot');

      await act(async () => {
        render(
          <ConversationTypeProvider>
            <ModeratorScreen authType={'user'} />
            <BotNameProbe />
          </ConversationTypeProvider>,
        );
      });

      await waitFor(() => {
        expect(screen.getByTestId('bot-name-probe')).toHaveTextContent('CustomBot');
      });
    });

    it("resets the shared bot name back to 'Berkie' when ModeratorScreen unmounts", async () => {
      (resolveConversationBotName as jest.Mock).mockImplementationOnce(() => 'CustomBot');

      const { rerender } = render(
        <ConversationTypeProvider>
          <ModeratorScreen authType={'user'} />
          <BotNameProbe />
        </ConversationTypeProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('bot-name-probe')).toHaveTextContent('CustomBot');
      });

      // Re-render the same provider instance without ModeratorScreen, so only its
      // unmount cleanup runs — a fresh provider would default to 'Berkie' regardless
      // of whether the cleanup actually fired, which would make this test meaningless.
      await act(async () => {
        rerender(
          <ConversationTypeProvider>
            <BotNameProbe />
          </ConversationTypeProvider>,
        );
      });

      expect(screen.getByTestId('bot-name-probe')).toHaveTextContent('Berkie');
    });
  });

  describe('passages people asked Berkie about', () => {
    const askedPassage = {
      chunkId: 'chunk-1',
      createdAt: '2025-10-17T13:51:00.000Z',
      text: 'The strong force acts between quarks.',
      count: 4,
      groupChat: 'posted',
    };
    const unpackerOn = {
      ...mockConversation,
      features: [...mockConversation.features, { name: 'unpacker', enabled: true }],
    };

    const respondWith = (conversation: object) =>
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url.startsWith('conversations/')) return Promise.resolve(conversation);
        if (url.startsWith('unpack/')) return Promise.resolve({ passages: [askedPassage] });
        return Promise.resolve(mockMessages);
      });

    const bar = () => screen.findByRole('button', { name: /Passages people asked Berkie about/ });

    beforeEach(() => sessionStorage.clear());
    afterEach(() => (GetChannelPasscode as jest.Mock).mockReturnValue('mock-passcode'));

    it('shows the bar when the Unpacker is on, loading the list with the moderator passcode', async () => {
      respondWith(unpackerOn);

      render(<ModeratorScreen authType={'user'} />);

      expect(await bar()).toHaveAttribute('aria-expanded', 'false');
      await waitFor(() =>
        expect(within(screen.getByRole('region', { name: /Passages people/ })).getByText('1')).toBeInTheDocument(),
      );
      expect(RetrieveData).toHaveBeenCalledWith(
        `unpack/${CONVERSATION_ID}/asked-passages?channel=moderator,mock-passcode`,
        expect.any(String),
      );
    });

    it('leaves the bar out when the Unpacker is off', async () => {
      respondWith(mockConversation);

      await act(async () => {
        render(<ModeratorScreen authType={'user'} />);
      });

      await waitFor(() => expect(screen.getByText('Test insight')).toBeInTheDocument());
      expect(screen.queryByRole('region', { name: /Passages people/ })).not.toBeInTheDocument();
      expect(RetrieveData).not.toHaveBeenCalledWith(expect.stringMatching(/^unpack\//), expect.anything());
    });

    it('leaves the bar out when the link has no transcript channel, since nothing would show the passages', async () => {
      respondWith(unpackerOn);
      (GetChannelPasscode as jest.Mock).mockImplementation((name: string) =>
        name === 'transcript' ? null : 'mock-passcode',
      );

      await act(async () => {
        render(<ModeratorScreen authType={'user'} />);
      });

      await waitFor(() => expect(screen.getByText('Test insight')).toBeInTheDocument());
      expect(screen.queryByRole('region', { name: /Passages people/ })).not.toBeInTheDocument();
      expect(RetrieveData).not.toHaveBeenCalledWith(expect.stringMatching(/^unpack\//), expect.anything());
    });

    it('treats an event with an end time and no active flag as ended', async () => {
      respondWith({ ...unpackerOn, active: undefined, endTime: '2025-10-17T15:00:00.000Z' });

      render(<ModeratorScreen authType={'user'} />);

      await waitFor(async () => expect(await bar()).toHaveAttribute('aria-expanded', 'true'));
    });

    it('switches to the ended wording when the event ends with the page open, and back if it starts again', async () => {
      const user = userEvent.setup();
      respondWith(unpackerOn);
      render(<ModeratorScreen authType={'user'} />);
      await user.click(await bar());
      await screen.findByText(/2 or more people asked Berkie to unpack/);

      act(() => socketHandler('conversation:stopped')({ conversationId: CONVERSATION_ID }));

      expect(screen.getByText(/The event has ended. These are the final counts/)).toBeInTheDocument();
      act(() => socketHandler('conversation:started')({ conversationId: CONVERSATION_ID }));
      expect(screen.getByText(/2 or more people asked Berkie to unpack/)).toBeInTheDocument();
    });

    it('opens the drawer by default once the event has ended', async () => {
      respondWith({ ...unpackerOn, active: false, endTime: '2025-10-17T15:00:00.000Z' });

      render(<ModeratorScreen authType={'user'} />);

      await waitFor(async () => expect(await bar()).toHaveAttribute('aria-expanded', 'true'));
    });

    it('focuses the transcript on a passage when its row is selected, and an insight card clears the selection', async () => {
      const user = userEvent.setup();
      respondWith(unpackerOn);
      render(<ModeratorScreen authType={'user'} />);
      await user.click(await bar());
      const row = await screen.findByRole('button', { name: /4 people asked/ });

      await user.click(row);

      expect(Transcript).toHaveBeenLastCalledWith(
        expect.objectContaining({ focusPassage: { requestId: 1, chunkIds: ['chunk-1'] }, focusTimeRange: null }),
        undefined,
      );
      expect(row).toHaveAttribute('aria-current', 'true');
      await user.click(row);
      expect(Transcript).toHaveBeenLastCalledWith(
        expect.objectContaining({ focusPassage: { requestId: 2, chunkIds: ['chunk-1'] } }),
        undefined,
      );

      await user.click(screen.getByText('Test insight'));

      expect(row).not.toHaveAttribute('aria-current');
      expect(Transcript).toHaveBeenLastCalledWith(expect.objectContaining({ focusPassage: null }), undefined);
    });
  });

  describe('insight feed scrolling', () => {
    const newInsight = {
      id: '5',
      pseudonym: 'Back Channel Insights Agent',
      createdAt: '2025-10-17T12:20:00Z',
      channels: ['moderator'],
      body: {
        insights: [{ value: 'Newest insight', source: 'ai' }],
        timestamp: { start: '2025-10-17T12:15:00Z', end: '2025-10-17T12:20:00Z' },
      },
    };

    const sizeFeed = (feed: HTMLElement, sizes: { scrollHeight: number; clientHeight: number }) => {
      Object.defineProperty(feed, 'scrollHeight', { value: sizes.scrollHeight, configurable: true });
      Object.defineProperty(feed, 'clientHeight', { value: sizes.clientHeight, configurable: true });
    };

    const renderFeedScrolledTo = async (scrollTop: number) => {
      await act(async () => {
        render(<ModeratorScreen authType={'user'} />);
      });
      await screen.findByText('Test insight');
      const feed = document.getElementById('scroll-view')!;
      sizeFeed(feed, { scrollHeight: 1000, clientHeight: 400 });
      Object.defineProperty(feed, 'scrollTop', { value: scrollTop, writable: true, configurable: true });
      fireEvent.scroll(feed);
      return feed;
    };

    afterEach(() => {
      delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    });

    it('brings a new card into view when the moderator is reading the newest ones', async () => {
      const feed = await renderFeedScrolledTo(600);
      sizeFeed(feed, { scrollHeight: 1200, clientHeight: 400 });

      act(() => socketHandler('message:new')(newInsight));

      await screen.findByText('Newest insight');
      expect(feed.scrollTop).toBe(1200);
    });

    it('leaves the feed where it is when the moderator has scrolled up', async () => {
      const feed = await renderFeedScrolledTo(100);
      sizeFeed(feed, { scrollHeight: 1200, clientHeight: 400 });

      act(() => socketHandler('message:new')(newInsight));

      await screen.findByText('Newest insight');
      expect(feed.scrollTop).toBe(100);
    });

    it('keeps the newest cards in view when the feed gets shorter, such as when the drawer opens', async () => {
      let resized: () => void = () => {};
      (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
        disconnect() {}
      };
      const feed = await renderFeedScrolledTo(600);
      sizeFeed(feed, { scrollHeight: 1000, clientHeight: 250 });

      act(() => resized());

      expect(feed.scrollTop).toBe(1000);
    });
  });
});
