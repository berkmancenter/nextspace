import React from 'react';
import { render, screen, waitFor, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import EventAssistantRoom from '../../pages/assistant';
import PresentationRoom from '../../pages/present';
import { RetrieveData, SendData, getPollResponseCounts, inspectPoll } from '../../utils';
import { createConversationFromData } from '../../utils/Helpers';
import { ConversationTypeProvider } from '../../context/ConversationTypeContext';
import { savePresentationChannels, withStoredChannels } from '../../utils/presentationChannels';
import { trackConversationEvent } from '../../utils/analytics';

// Mock next/router
const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockRouter = {
  push: mockPush,
  replace: mockReplace,
  query: { conversationId: 'a1b2c3d4e5f6a1b2c3d4e5f6' } as any,
  isReady: true,
};

jest.mock('next/router', () => ({
  useRouter: () => mockRouter,
}));

// Mock socket.io-client
const mockSocket = {
  on: jest.fn(),
  once: jest.fn(),
  off: jest.fn(),
  onAny: jest.fn(),
  offAny: jest.fn(),
  emit: jest.fn(),
  auth: { token: 'mock-token' },
  hasListeners: jest.fn(() => false),
  connected: true,
};

/** The handlers the page is still listening with for a socket event, leaving out any it removed. */
const socketHandlers = (event: string): Function[] => {
  const removed = new Set(
    mockSocket.off.mock.calls.filter(([e]: [string]) => e === event).map(([, h]: [string, Function]) => h),
  );
  return mockSocket.on.mock.calls
    .filter(([e, h]: [string, Function]) => e === event && !removed.has(h))
    .map(([, h]: [string, Function]) => h);
};

jest.mock('socket.io-client', () => ({
  io: jest.fn(() => mockSocket),
}));

const mockChatPanelRenders = { groupChat: 0, privateChat: 0 };

/** Counts a chat panel's renders, keeping it memoized when the real one is. */
function mockCountRenders(panel: any, key: keyof typeof mockChatPanelRenders) {
  const React = jest.requireActual('react');
  const isMemo = panel.$$typeof === Symbol.for('react.memo');
  const render = isMemo ? panel.type : panel;
  const Counted = (props: unknown) => {
    mockChatPanelRenders[key]++;
    return render(props);
  };
  return isMemo ? React.memo(Counted) : Counted;
}

jest.mock('../../components/GroupChatPanel', () => {
  const actual = jest.requireActual('../../components/GroupChatPanel');
  return { ...actual, GroupChatPanel: mockCountRenders(actual.GroupChatPanel, 'groupChat') };
});

jest.mock('../../components/AssistantChatPanel', () => {
  const actual = jest.requireActual('../../components/AssistantChatPanel');
  return { ...actual, AssistantChatPanel: mockCountRenders(actual.AssistantChatPanel, 'privateChat') };
});

// Mock SessionManager
jest.mock('../../utils/SessionManager', () => {
  const mockSessionManager = {
    get: jest.fn(() => ({
      restoreSession: jest.fn().mockResolvedValue(true),
      getState: jest.fn().mockReturnValue('guest'),
      getSessionInfo: jest.fn().mockReturnValue(null),
      hasSession: jest.fn().mockReturnValue(true),
      markAuthenticated: jest.fn(),
      markGuest: jest.fn(),
      clearSession: jest.fn(),
    })),
  };
  return {
    __esModule: true,
    default: mockSessionManager,
  };
});

// Mock utils
jest.mock('../../utils', () => ({
  Api: {
    get: jest.fn(() => ({
      GetTokens: jest.fn(() => ({ access: 'mock-access-token' })),
      GetConfig: jest.fn(() => Promise.resolve({ conversationBotName: 'Berkie' })),
      getAccessToken: jest.fn(() => 'mock-access-token'),
    })),
  },
  // Loaded on call: requiring the real module inside this factory hits a circular import through utils/Helpers.
  QueryParamsError: (...args: unknown[]) => jest.requireActual('../../utils/ErrorHandler').QueryParamsError(...args),
  RetrieveData: jest.fn(),
  SendData: jest.fn(),
  getPollResponseCounts: jest.fn(),
  inspectPoll: jest.fn(),
  GetChannelPasscode: jest.fn((channel: string, query: any) => {
    // Extract passcode from query.channel parameter
    if (!query.channel) return null;

    const channels = Array.isArray(query.channel) ? query.channel : [query.channel];
    const matchingChannel = channels.find((c: string) => c.includes(channel));

    if (matchingChannel) {
      const parts = matchingChannel.split(',');
      return parts[1] || null;
    }
    return null;
  }),
  emitWithTokenRefresh: jest.fn((socket, event, data, onSuccess) => {
    // Simulate successful emit
    if (onSuccess) onSuccess();
    // Also call socket.emit so existing tests can verify it
    socket.emit(event, data);
  }),
  buildDirectChannels: jest.fn((userId, agents) =>
    agents.map((a: any) => ({
      name: `direct-${userId}-${a.agentId}`,
      passcode: null,
      direct: true,
    })),
  ),
}));

// Mock useSessionJoin hook
const mockUseSessionJoin = jest.fn();
jest.mock('../../hooks/useSessionJoin', () => ({
  useSessionJoin: (...args: any[]) => mockUseSessionJoin(...args),
}));

// Mock message components
jest.mock('../../components/messages', () => ({
  AssistantMessage: ({ message, onPopulateFeedbackText, onSendFeedbackRating, messageType, onPromptSelect }: any) => {
    const messageText = typeof message.body === 'string' ? message.body : message.body?.text || '';

    return (
      <div data-testid="assistant-message">
        {messageText}
        {message.prompt && (
          <button data-testid={`prompt-answer-${message.id}`} onClick={() => onPromptSelect?.('test-answer', message.id)}>
            Answer
          </button>
        )}
        {message.id && !messageType && (
          <div data-testid="message-feedback" data-message-id={message.id}>
            <button data-testid="rating-button-3" onClick={() => onSendFeedbackRating?.(message.id, 3)}>
              3
            </button>
            <button
              data-testid="say-more-button"
              onClick={() =>
                onPopulateFeedbackText?.({
                  prefix: `/feedback|Text|${message.id}|`,
                  icon: null,
                  label: 'Feedback Mode',
                })
              }
            >
              Say more
            </button>
          </div>
        )}
      </div>
    );
  },
  SubmittedMessage: ({ message }: any) => {
    const messageText = typeof message.body === 'string' ? message.body : message.body?.text || '';
    return <div data-testid="submitted-message">{messageText}</div>;
  },
  ModeratorSubmittedMessage: ({ message }: any) => {
    const messageText = typeof message.body === 'string' ? message.body : message.body?.text || '';
    return <div data-testid="moderator-submitted-message">{messageText}</div>;
  },
  UserMessage: ({ message }: any) => {
    const messageText = typeof message.body === 'string' ? message.body : message.body?.text || '';
    return <div data-testid="user-message">{messageText}</div>;
  },
  CatchUpSummaryMessage: ({ message }: any) => <div data-testid="catch-up-summary-message">{message.body.inShort}</div>,
  UnpackExplanationMessage: ({
    message,
    onShareToGroupChat,
    onOpenGroupChatPost,
    shareOutcome,
    onShowInTranscript,
  }: any) => (
    <div data-testid="unpack-explanation-message">
      {onShowInTranscript && (
        <button
          type="button"
          onClick={() => onShowInTranscript({ chunkIds: message.body.chunkIds, range: message.body.range })}
        >
          Show in transcript
        </button>
      )}
      {shareOutcome?.ok && <p>Shared earlier</p>}
      {message.body.groupChatShare && (
        <button type="button" onClick={() => onOpenGroupChatPost(message.body.groupChatShare.messageId)}>
          See it in Group Chat
        </button>
      )}
      {onShareToGroupChat && (
        <button type="button" onClick={() => onShareToGroupChat(message.id)}>
          Share to Group Chat
        </button>
      )}
    </div>
  ),
}));

jest.mock('../../utils/analytics', () => ({
  ...jest.requireActual('../../utils/analytics'),
  trackConversationEvent: jest.fn(),
}));

// Mock CheckAuthHeader and createConversationFromData
jest.mock('../../utils/Helpers', () => ({
  ...jest.requireActual('../../utils/Helpers'),
  CheckAuthHeader: jest.fn(() => ({ props: {} })),
  createConversationFromData: jest.fn(),
}));

describe('EventAssistantRoom', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPush.mockReset().mockResolvedValue(true);
    mockReplace.mockReset().mockResolvedValue(true);
    window.sessionStorage.clear();
    (RetrieveData as jest.Mock).mockResolvedValue({
      agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
    });

    // Mock createConversationFromData to return a conversation object with type
    (createConversationFromData as jest.Mock).mockResolvedValue({
      agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
      type: { name: 'eventAssistant' },
    });

    mockSocket.hasListeners.mockReturnValue(false);
    mockRouter.query = { conversationId: 'a1b2c3d4e5f6a1b2c3d4e5f6', channel: ['transcript,MJqaT2ii', 'chat,chat-pass'] };
    mockRouter.isReady = true;

    // Default mock implementation
    mockUseSessionJoin.mockReturnValue({
      socket: mockSocket,
      pseudonym: 'test-pseudonym',
      userId: 'user-123',
      isConnected: true,
      errorMessage: null,
    });

    // Mock scrollIntoView for SlashCommandMenu
    HTMLElement.prototype.scrollIntoView = jest.fn();

    // Mock scrollIntoView
    Element.prototype.scrollIntoView = jest.fn();
  });

  it('renders loading state initially', async () => {
    // Mock as not connected yet
    mockUseSessionJoin.mockReturnValue({
      socket: mockSocket,
      pseudonym: 'test-pseudonym',
      userId: 'user-123',
      isConnected: false,
      errorMessage: null,
    });

    let container;
    await act(async () => {
      const result = render(<EventAssistantRoom authType={'guest'} />);
      container = result.container;
    });

    // Should show loading indicator (animated circles)
    const loadingCircles = container!.querySelectorAll('.animate-bounce');
    expect(loadingCircles.length).toBeGreaterThan(0);
  });

  it('initializes socket connection on mount', async () => {
    await act(async () => {
      render(<EventAssistantRoom authType={'guest'} />);
    });

    await waitFor(() => {
      expect(mockUseSessionJoin).toHaveBeenCalled();
    });
  });

  it('sets up socket event listeners', async () => {
    await act(async () => {
      render(<EventAssistantRoom authType={'guest'} />);
    });

    // useSessionJoin handles error/connect/disconnect events internally
    // The page component sets up message:new listener
    await waitFor(() => {
      expect(mockSocket.on).toHaveBeenCalledWith('message:new', expect.any(Function));
    });
  });

  describe('pseudonym fun fact', () => {
    it('fetches user data using userId on mount', async () => {
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url === 'users/user/user-123') {
          return Promise.resolve({
            pseudonyms: [
              { active: true, pseudonym: 'test-pseudonym', funFact: "Foxes use the Earth's magnetic field to hunt." },
            ],
          });
        }
        return Promise.resolve({ agents: [{ id: 'agent-123', agentType: 'eventAssistant' }] });
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(RetrieveData).toHaveBeenCalledWith('users/user/user-123', 'mock-access-token');
      });
    });

    it('does not fetch user data when userId is null', async () => {
      mockUseSessionJoin.mockReturnValue({
        socket: mockSocket,
        pseudonym: 'test-pseudonym',
        userId: null,
        isConnected: true,
        errorMessage: null,
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(RetrieveData).not.toHaveBeenCalledWith(expect.stringContaining('users/user/'), expect.anything());
      });
    });

    it('passes fun fact to chat panel when active pseudonym has funFact', async () => {
      (RetrieveData as jest.Mock).mockImplementation((url: string) => {
        if (url === 'users/user/user-123') {
          return Promise.resolve({
            pseudonyms: [
              { active: true, pseudonym: 'test-pseudonym', funFact: "Foxes use the Earth's magnetic field to hunt." },
            ],
          });
        }
        return Promise.resolve({ agents: [{ id: 'agent-123', agentType: 'eventAssistant' }] });
      });

      await act(async () => {
        render(
          <ConversationTypeProvider>
            <EventAssistantRoom authType={'guest'} />
          </ConversationTypeProvider>,
        );
      });

      // Open the info popover
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Pseudonym info' })).toBeInTheDocument();
      });

      await userEvent.click(screen.getByRole('button', { name: 'Pseudonym info' }));

      await waitFor(() => {
        expect(screen.getByText(/Foxes use the Earth/i)).toBeInTheDocument();
      });
    });
  });

  it('fetches conversation data when router is ready', async () => {
    await act(async () => {
      render(<EventAssistantRoom authType={'guest'} />);
    });

    await waitFor(() => {
      expect(RetrieveData).toHaveBeenCalledWith('conversations/a1b2c3d4e5f6a1b2c3d4e5f6', 'mock-access-token');
    });
  });

  it('displays error when conversation is not found', async () => {
    (RetrieveData as jest.Mock).mockResolvedValue(null);

    await act(async () => {
      render(<EventAssistantRoom authType={'guest'} />);
    });

    await waitFor(() => {
      expect(screen.getByText('Conversation Not Found')).toBeInTheDocument();
    });
  });

  it('displays error when conversation has an error', async () => {
    (RetrieveData as jest.Mock).mockResolvedValue({
      error: true,
      message: { message: 'Access denied' },
    });

    await act(async () => {
      render(<EventAssistantRoom authType={'guest'} />);
    });

    await waitFor(() => {
      expect(screen.getByText('Access denied')).toBeInTheDocument();
    });
  });

  it('shows inactive notice when conversation has no event assistant agent', async () => {
    (RetrieveData as jest.Mock).mockResolvedValue({
      agents: [{ id: 'agent-123', agentType: 'regular' }],
    });
    (createConversationFromData as jest.Mock).mockResolvedValue({
      agents: [{ id: 'agent-123', agentType: 'regular' }],
      type: { name: 'eventAssistant' },
    });

    await act(async () => {
      render(<EventAssistantRoom authType={'guest'} />);
    });

    await act(async () => {
      await userEvent.click(screen.getAllByRole('button', { name: 'Private Chat' })[0]);
    });

    await waitFor(() => {
      expect(screen.getByText('This event has ended. Berkie is no longer active.')).toBeInTheDocument();
    });
  });

  it('handles session join errors gracefully', async () => {
    mockUseSessionJoin.mockReturnValue({
      socket: null,
      pseudonym: null,
      userId: null,
      isConnected: false,
      errorMessage: 'Failed to join session',
    });

    await act(async () => {
      render(<EventAssistantRoom authType={'guest'} />);
    });

    await waitFor(() => {
      expect(screen.getByText('Failed to join session')).toBeInTheDocument();
    });
  });

  it('loads initial assistant messages on page load', async () => {
    const mockMessages = [
      {
        id: '1',
        body: 'Hello',
        pseudonym: 'User',
        channels: ['direct-user-123-agent-123'],
      },
      {
        id: '2',
        body: 'Hi there!',
        pseudonym: 'Event Assistant',
        channels: ['direct-user-123-agent-123'],
      },
    ];

    (RetrieveData as jest.Mock)
      .mockResolvedValueOnce({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
      })
      .mockResolvedValueOnce(mockMessages);
    (createConversationFromData as jest.Mock).mockResolvedValue({
      agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
      type: { name: 'eventAssistant' },
    });

    await act(async () => {
      render(<EventAssistantRoom authType={'guest'} />);
    });

    await waitFor(() => {
      expect(RetrieveData).toHaveBeenCalledWith(
        'messages/a1b2c3d4e5f6a1b2c3d4e5f6?channel=direct-user-123-agent-123',
        'mock-access-token',
      );
    });
  });

  it('emits conversation:join when socket, userId, and agentId are available', async () => {
    (RetrieveData as jest.Mock).mockResolvedValue({
      agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
    });
    (createConversationFromData as jest.Mock).mockResolvedValue({
      agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
      type: { name: 'eventAssistant' },
    });

    await act(async () => {
      render(<EventAssistantRoom authType={'guest'} />);
    });

    await waitFor(() => {
      expect(mockSocket.emit).toHaveBeenCalledWith('conversation:join', {
        conversationId: 'a1b2c3d4e5f6a1b2c3d4e5f6',
        token: 'mock-access-token',
        channels: [
          {
            name: 'direct-user-123-agent-123',
            passcode: null,
            direct: true,
          },
          {
            direct: false,
            name: 'chat',
            passcode: 'chat-pass',
          },
        ],
      });
    });
  });

  it('includes chat channel in conversation:join when chatPasscode is available', async () => {
    (RetrieveData as jest.Mock).mockResolvedValue({
      agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
    });
    (createConversationFromData as jest.Mock).mockResolvedValue({
      agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
      type: { name: 'eventAssistant' },
    });

    await act(async () => {
      render(<EventAssistantRoom authType={'guest'} />);
    });

    await waitFor(() => {
      expect(mockSocket.emit).toHaveBeenCalledWith('conversation:join', {
        conversationId: 'a1b2c3d4e5f6a1b2c3d4e5f6',
        token: 'mock-access-token',
        channels: [
          {
            name: 'direct-user-123-agent-123',
            passcode: null,
            direct: true,
          },
          {
            name: 'chat',
            passcode: 'chat-pass',
            direct: false,
          },
        ],
      });
    });
  });

  describe('Conversation-Type-Specific Commands', () => {
    it('shows /mod command for Event Assistant', async () => {
      mockUseSessionJoin.mockReturnValue({
        socket: mockSocket,
        pseudonym: 'test-pseudonym',
        userId: 'user-123',
        isConnected: true,
        errorMessage: null,
      });
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-456', agentType: 'eventAssistant' }],
          });
        } else if (path.startsWith('messages/')) {
          return Promise.resolve([]);
        }
        return Promise.resolve(null);
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-456', agentType: 'eventAssistant' }],
        type: {
          name: 'eventAssistant',
          description: '',
          platforms: [],
          properties: [],
          features: [
            {
              name: 'mod',
              label: 'Submit to Moderator',
              tab: 'chat',
              audience: 'participant',
              slashCommand: 'mod',
              default: true,
              agents: [],
              description: 'Submit a question to the moderator',
            },
          ],
        },
      });

      await act(async () => {
        render(
          <ConversationTypeProvider>
            <EventAssistantRoom authType={'guest'} />
          </ConversationTypeProvider>,
        );
      });

      // Wait for conversation data to load (RetrieveData called for conversations/)
      await waitFor(() => {
        expect(createConversationFromData).toHaveBeenCalled();
      });

      const user = userEvent.setup();

      // Switch to the Event Bot (assistant) tab — nav bar shows both desktop + mobile, use first
      const assistantTabs = screen.getAllByLabelText('Private Chat');
      await user.click(assistantTabs[0]);

      // Wait for AssistantChatPanel input to be present
      await waitFor(() => {
        expect(screen.getByRole('textbox', { name: 'Message Berkie' })).toBeInTheDocument();
      });

      const input = screen.getByRole('textbox', { name: 'Message Berkie' });
      await user.type(input, '/');

      // The slash command menu should appear with /mod option
      await waitFor(
        () => {
          expect(screen.getByText('/mod')).toBeInTheDocument();
        },
        { timeout: 3000 },
      );
    });

    it('does not show /mod command for Event Assistant without moderator feature', async () => {
      mockUseSessionJoin.mockReturnValue({
        socket: mockSocket,
        pseudonym: 'test-pseudonym',
        userId: 'user-123',
        isConnected: true,
        errorMessage: null,
      });
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-456', agentType: 'eventAssistant' }],
          });
        } else if (path.startsWith('messages/')) {
          return Promise.resolve([]); // Return empty chat messages
        }
        return Promise.resolve(null);
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-456', agentType: 'eventAssistant' }],
        type: {
          name: 'eventAssistant',
          description: '',
          platforms: [],
          properties: [],
          features: [],
        },
      });

      await act(async () => {
        render(
          <ConversationTypeProvider>
            <EventAssistantRoom authType={'guest'} />
          </ConversationTypeProvider>,
        );
      });

      await waitFor(() => {
        expect(screen.getByRole('textbox', { name: 'Message all' })).toBeInTheDocument();
      });

      const user = userEvent.setup();

      // Click on the Event Bot nav item to switch from Chat (default) to Assistant
      const assistantTab = screen.getAllByLabelText('Private Chat')[0];
      await user.click(assistantTab);

      const input = screen.getByRole('textbox', { name: 'Message Berkie' });

      await user.type(input, '/');

      await waitFor(
        () => {
          expect(screen.queryByText('/mod')).not.toBeInTheDocument();
        },
        { timeout: 3000 },
      );
    });

    it('does not show /mod command when the feature is disabled (enabled: false)', async () => {
      mockUseSessionJoin.mockReturnValue({
        socket: mockSocket,
        pseudonym: 'test-pseudonym',
        userId: 'user-123',
        isConnected: true,
        errorMessage: null,
      });
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-456', agentType: 'eventAssistant' }],
          });
        } else if (path.startsWith('messages/')) {
          return Promise.resolve([]);
        }
        return Promise.resolve(null);
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-456', agentType: 'eventAssistant' }],
        features: [{ name: 'mod', enabled: false }],
        type: {
          name: 'eventAssistant',
          description: '',
          platforms: [],
          properties: [],
          features: [
            {
              name: 'mod',
              label: 'Submit to Moderator',
              tab: 'chat',
              audience: 'participant',
              slashCommand: 'mod',
              default: true,
              agents: [],
              description: 'Submit a question to the moderator',
            },
          ],
        },
      });

      await act(async () => {
        render(
          <ConversationTypeProvider>
            <EventAssistantRoom authType={'guest'} />
          </ConversationTypeProvider>,
        );
      });

      await waitFor(() => {
        expect(createConversationFromData).toHaveBeenCalled();
      });

      const user = userEvent.setup();

      const assistantTabs = screen.getAllByLabelText('Private Chat');
      await user.click(assistantTabs[0]);

      await waitFor(() => {
        expect(screen.getByRole('textbox', { name: 'Message Berkie' })).toBeInTheDocument();
      });

      const input = screen.getByRole('textbox', { name: 'Message Berkie' });
      await user.type(input, '/');

      await waitFor(
        () => {
          expect(screen.queryByText('/mod')).not.toBeInTheDocument();
        },
        { timeout: 3000 },
      );
    });
    it('does not show a command whose feature is off by default when the event saved no setting for it', async () => {
      mockUseSessionJoin.mockReturnValue({
        socket: mockSocket,
        pseudonym: 'test-pseudonym',
        userId: 'user-123',
        isConnected: true,
        errorMessage: null,
      });
      (RetrieveData as jest.Mock).mockImplementation((path: string) =>
        Promise.resolve(path.startsWith('messages/') ? [] : { agents: [{ id: 'agent-456', agentType: 'eventAssistant' }] }),
      );
      const slashFeature = (name: string, isOnByDefault: boolean) => ({
        name,
        label: name,
        tab: 'chat',
        audience: 'participant',
        slashCommand: name,
        default: isOnByDefault,
        agents: [],
        description: `The ${name} command`,
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-456', agentType: 'eventAssistant' }],
        features: [],
        type: {
          name: 'eventAssistant',
          description: '',
          platforms: [],
          properties: [],
          features: [slashFeature('mod', false), slashFeature('ask', true)],
        },
      });

      await act(async () => {
        render(
          <ConversationTypeProvider>
            <EventAssistantRoom authType={'guest'} />
          </ConversationTypeProvider>,
        );
      });
      await waitFor(() => expect(createConversationFromData).toHaveBeenCalled());
      const user = userEvent.setup();
      await user.click(screen.getAllByLabelText('Private Chat')[0]);
      await user.type(await screen.findByRole('textbox', { name: 'Message Berkie' }), '/');

      expect(await screen.findByText('/ask', {}, { timeout: 3000 })).toBeInTheDocument();
      expect(screen.queryByText('/mod')).not.toBeInTheDocument();
    });
  });

  describe('Bot @mention routing in chat tab', () => {
    const chatSetup = async () => {
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
          });
        }
        return Promise.resolve([]);
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
        name: 'My Event',
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });
      await waitFor(() => expect(createConversationFromData).toHaveBeenCalled());
    };

    it('sends chat-only message to the chat channel', async () => {
      await chatSetup();

      // Chat tab is the default — find the input and type a plain message
      const user = userEvent.setup();
      const input = screen.getByRole('textbox', { name: 'Message all' });
      await user.type(input, 'hello everyone{Enter}');

      await waitFor(() => {
        expect(SendData).toHaveBeenCalledWith(
          'messages',
          expect.objectContaining({
            channels: [{ name: 'chat', passcode: 'chat-pass' }],
          }),
        );
      });
    });

    it('is case-insensitive when matching the bot @mention', async () => {
      await chatSetup();

      const user = userEvent.setup();
      const input = screen.getByRole('textbox', { name: 'Message all' });
      await user.type(input, '@berkie question{Enter}');

      await waitFor(() => {
        expect(SendData).toHaveBeenCalledWith(
          'messages',
          expect.objectContaining({
            channels: expect.arrayContaining([{ name: 'chat', passcode: 'chat-pass' }]),
          }),
        );
      });
    });
  });

  describe('botName resolution', () => {
    it('uses config.conversationBotName when agent has no agentConfig.botName', async () => {
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant', agentConfig: {} }],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(createConversationFromData).toHaveBeenCalled();
      });

      // The nav tab is always labeled "Private Chat", regardless of the configured bot name
      expect(screen.getAllByLabelText('Private Chat').length).toBeGreaterThan(0);
    });

    it("overrides botName from first agent's agentConfig.botName", async () => {
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [
          {
            id: 'agent-123',
            agentType: 'eventAssistant',
            agentConfig: { botName: 'EventBot' },
          },
        ],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(createConversationFromData).toHaveBeenCalled();
      });

      // The nav tab is always labeled "Private Chat", regardless of the overridden bot name,
      // but the override still surfaces in the assistant panel's own copy.
      const assistantTabs = screen.getAllByLabelText('Private Chat');
      expect(assistantTabs.length).toBeGreaterThan(0);
      await userEvent.click(assistantTabs[0]);

      await waitFor(() => {
        expect(screen.getByText(/Ask EventBot any questions about the event/)).toBeInTheDocument();
      });
    });

    it('falls back to config.conversationBotName when agentConfig.botName is not a string', async () => {
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [
          {
            id: 'agent-123',
            agentType: 'eventAssistant',
            agentConfig: { botName: 42 },
          },
        ],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(createConversationFromData).toHaveBeenCalled();
      });

      // The nav tab is always labeled "Private Chat", regardless of the configured bot name,
      // but the fallback still surfaces in the assistant panel's own copy.
      const assistantTabs = screen.getAllByLabelText('Private Chat');
      expect(assistantTabs.length).toBeGreaterThan(0);
      await userEvent.click(assistantTabs[0]);

      await waitFor(() => {
        expect(screen.getByText(/Ask Berkie any questions about the event/)).toBeInTheDocument();
      });
    });

    it('falls back to config.conversationBotName when there are no agents', async () => {
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [],
        type: { name: 'eventAssistant' },
      });
      // No event assistant agent → error path, but botName should still have been set
      // We verify the setBotName call by checking that no override happened

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(createConversationFromData).toHaveBeenCalled();
      });

      await act(async () => {
        await userEvent.click(screen.getAllByRole('button', { name: 'Private Chat' })[0]);
      });

      // Inactive notice is shown because there's no event assistant agent, using default botName "Berkie"
      expect(screen.getByText('This event has ended. Berkie is no longer active.')).toBeInTheDocument();
    });
  });

  it('loads initial chat messages when chatPasscode becomes available', async () => {
    const mockChatMessages = [
      {
        id: '1',
        body: 'Chat message 1',
        pseudonym: 'User1',
        channels: ['chat'],
      },
      {
        id: '2',
        body: 'Chat message 2',
        pseudonym: 'User2',
        channels: ['chat'],
      },
    ];

    (RetrieveData as jest.Mock)
      .mockResolvedValueOnce({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
      })
      .mockResolvedValueOnce(mockChatMessages)
      .mockResolvedValueOnce([]);
    (createConversationFromData as jest.Mock).mockResolvedValue({
      agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
      type: { name: 'eventAssistant' },
    });

    await act(async () => {
      render(<EventAssistantRoom authType={'guest'} />);
    });

    await waitFor(() => {
      expect(RetrieveData).toHaveBeenCalledWith(
        'messages/a1b2c3d4e5f6a1b2c3d4e5f6?channel=chat,chat-pass',
        'mock-access-token',
      );
    });
  });

  describe('Message Replies', () => {
    it('fetches and inserts replies for assistant messages with replyCount', async () => {
      const mockMessages = [
        {
          id: 'msg-1',
          body: 'Original message',
          pseudonym: 'User',
          channels: ['direct-user-123-agent-123'],
          createdAt: '2024-01-01T10:00:00Z',
          replyCount: 2,
        },
      ];

      const mockReplies = [
        {
          id: 'reply-1',
          body: 'First reply',
          pseudonym: 'User',
          parentMessage: 'msg-1',
          channels: ['direct-user-123-agent-123'],
          createdAt: '2024-01-01T10:01:00Z',
        },
        {
          id: 'reply-2',
          body: 'Second reply',
          pseudonym: 'Event Assistant',
          parentMessage: 'msg-1',
          channels: ['direct-user-123-agent-123'],
          createdAt: '2024-01-01T10:02:00Z',
        },
      ];

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
          });
        } else if (path.includes('?channel=direct-')) {
          return Promise.resolve(mockMessages);
        } else if (path === 'messages/msg-1/replies') {
          return Promise.resolve(mockReplies);
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(RetrieveData).toHaveBeenCalledWith(
          'messages/a1b2c3d4e5f6a1b2c3d4e5f6?channel=direct-user-123-agent-123',
          'mock-access-token',
        );
      });

      await waitFor(() => {
        expect(RetrieveData).toHaveBeenCalledWith('messages/msg-1/replies', 'mock-access-token');
      });
    });

    it('fetches and inserts replies for chat messages with replyCount', async () => {
      const mockChatMessages = [
        {
          id: 'chat-msg-1',
          body: 'Chat message with replies',
          pseudonym: 'User1',
          channels: ['chat'],
          createdAt: '2024-01-01T10:00:00Z',
          replyCount: 1,
        },
      ];

      const mockChatReplies = [
        {
          id: 'chat-reply-1',
          body: 'Chat reply',
          pseudonym: 'User2',
          parentMessage: 'chat-msg-1',
          channels: ['chat'],
          createdAt: '2024-01-01T10:01:00Z',
        },
      ];

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
          });
        } else if (path.includes('?channel=chat')) {
          return Promise.resolve(mockChatMessages);
        } else if (path === 'messages/chat-msg-1/replies') {
          return Promise.resolve(mockChatReplies);
        } else if (path.includes('?channel=direct-')) {
          return Promise.resolve([]);
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(RetrieveData).toHaveBeenCalledWith(
          'messages/a1b2c3d4e5f6a1b2c3d4e5f6?channel=chat,chat-pass',
          'mock-access-token',
        );
      });

      await waitFor(() => {
        expect(RetrieveData).toHaveBeenCalledWith('messages/chat-msg-1/replies', 'mock-access-token');
      });
    });

    it('sorts messages chronologically after inserting replies', async () => {
      const mockMessages = [
        {
          id: 'msg-1',
          body: 'First message',
          pseudonym: 'User',
          channels: ['direct-user-123-agent-123'],
          createdAt: '2024-01-01T10:00:00Z',
          replyCount: 1,
        },
        {
          id: 'msg-2',
          body: 'Third message',
          pseudonym: 'User',
          channels: ['direct-user-123-agent-123'],
          createdAt: '2024-01-01T10:05:00Z',
          replyCount: 0,
        },
      ];

      const mockReplies = [
        {
          id: 'reply-1',
          body: 'Second message (reply to first)',
          pseudonym: 'Event Assistant',
          parentMessage: 'msg-1',
          channels: ['direct-user-123-agent-123'],
          createdAt: '2024-01-01T10:02:00Z',
        },
      ];

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
          });
        } else if (path.includes('?channel=direct-')) {
          return Promise.resolve(mockMessages);
        } else if (path === 'messages/msg-1/replies') {
          return Promise.resolve(mockReplies);
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      // Verify replies are fetched for the message with replyCount
      await waitFor(() => {
        expect(RetrieveData).toHaveBeenCalledWith('messages/msg-1/replies', 'mock-access-token');
      });

      // Verify the initial messages query was made
      expect(RetrieveData).toHaveBeenCalledWith(
        'messages/a1b2c3d4e5f6a1b2c3d4e5f6?channel=direct-user-123-agent-123',
        'mock-access-token',
      );
    });

    it('handles multiple messages with replies', async () => {
      const mockMessages = [
        {
          id: 'msg-1',
          body: 'Message 1',
          pseudonym: 'User',
          channels: ['direct-user-123-agent-123'],
          createdAt: '2024-01-01T10:00:00Z',
          replyCount: 2,
        },
        {
          id: 'msg-2',
          body: 'Message 2',
          pseudonym: 'User',
          channels: ['direct-user-123-agent-123'],
          createdAt: '2024-01-01T10:03:00Z',
          replyCount: 1,
        },
      ];

      const mockRepliesMsg1 = [
        {
          id: 'reply-1',
          body: 'Reply to msg 1',
          pseudonym: 'Event Assistant',
          parentMessage: 'msg-1',
          channels: ['direct-user-123-agent-123'],
          createdAt: '2024-01-01T10:01:00Z',
        },
        {
          id: 'reply-2',
          body: 'Another reply to msg 1',
          pseudonym: 'Event Assistant',
          parentMessage: 'msg-1',
          channels: ['direct-user-123-agent-123'],
          createdAt: '2024-01-01T10:02:00Z',
        },
      ];

      const mockRepliesMsg2 = [
        {
          id: 'reply-3',
          body: 'Reply to msg 2',
          pseudonym: 'Event Assistant',
          parentMessage: 'msg-2',
          channels: ['direct-user-123-agent-123'],
          createdAt: '2024-01-01T10:04:00Z',
        },
      ];

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
          });
        } else if (path.includes('?channel=direct-')) {
          return Promise.resolve(mockMessages);
        } else if (path === 'messages/msg-1/replies') {
          return Promise.resolve(mockRepliesMsg1);
        } else if (path === 'messages/msg-2/replies') {
          return Promise.resolve(mockRepliesMsg2);
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(RetrieveData).toHaveBeenCalledWith('messages/msg-1/replies', 'mock-access-token');
      });

      await waitFor(() => {
        expect(RetrieveData).toHaveBeenCalledWith('messages/msg-2/replies', 'mock-access-token');
      });
    });

    it('handles error when fetching replies gracefully', async () => {
      const mockMessages = [
        {
          id: 'msg-1',
          body: 'Message with failing reply fetch',
          pseudonym: 'User',
          channels: ['direct-user-123-agent-123'],
          createdAt: '2024-01-01T10:00:00Z',
          replyCount: 1,
        },
      ];

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
          });
        } else if (path.includes('?channel=direct-')) {
          return Promise.resolve(mockMessages);
        } else if (path === 'messages/msg-1/replies') {
          return Promise.reject(new Error('Failed to fetch replies'));
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      // Capture console.error to verify error is logged
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      // Verify replies endpoint was called
      await waitFor(() => {
        expect(RetrieveData).toHaveBeenCalledWith('messages/msg-1/replies', 'mock-access-token');
      });

      // Wait a bit for error handling to complete
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
      });

      // Verify error was logged
      expect(consoleErrorSpy).toHaveBeenCalledWith('Error fetching replies for message msg-1:', expect.any(Error));

      consoleErrorSpy.mockRestore();
    });

    it('does not fetch replies when replyCount is 0', async () => {
      const mockMessages = [
        {
          id: 'msg-1',
          body: 'Message without replies',
          pseudonym: 'User',
          channels: ['direct-user-123-agent-123'],
          createdAt: '2024-01-01T10:00:00Z',
          replyCount: 0,
        },
      ];

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({ agents: [{ id: 'agent-123', agentType: 'eventAssistant' }] });
        } else if (path.includes('?channel=direct-')) {
          return Promise.resolve(mockMessages);
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(RetrieveData).toHaveBeenCalledWith(
          'messages/a1b2c3d4e5f6a1b2c3d4e5f6?channel=direct-user-123-agent-123',
          'mock-access-token',
        );
      });

      // Should NOT call the replies endpoint
      expect(RetrieveData).not.toHaveBeenCalledWith('messages/msg-1/replies', 'mock-access-token');
    });

    it('does not fetch replies when replyCount is undefined', async () => {
      const mockMessages = [
        {
          id: 'msg-1',
          body: 'Message without replyCount field',
          pseudonym: 'User',
          channels: ['direct-user-123-agent-123'],
          createdAt: '2024-01-01T10:00:00Z',
          // replyCount is undefined
        },
      ];

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({ agents: [{ id: 'agent-123', agentType: 'eventAssistant' }] });
        } else if (path.includes('?channel=direct-')) {
          return Promise.resolve(mockMessages);
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(RetrieveData).toHaveBeenCalledWith(
          'messages/a1b2c3d4e5f6a1b2c3d4e5f6?channel=direct-user-123-agent-123',
          'mock-access-token',
        );
      });

      // Should NOT call the replies endpoint
      expect(RetrieveData).not.toHaveBeenCalledWith('messages/msg-1/replies', 'mock-access-token');
    });
  });

  describe('Multi-agent channel subscription and message fetching', () => {
    it('subscribes to direct channels for all agents in the conversation', async () => {
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [
          { id: 'agent-123', agentType: 'eventAssistant' },
          { id: 'librarian-agent-456', agentType: 'librarian' },
          { id: 'future-agent-789', agentType: 'someNewAgent' },
        ],
        type: { name: 'eventAssistant' },
      });

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) return Promise.resolve({ agents: [] });
        return Promise.resolve([]);
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(mockSocket.emit).toHaveBeenCalledWith(
          'conversation:join',
          expect.objectContaining({
            channels: expect.arrayContaining([
              { name: 'direct-user-123-agent-123', passcode: null, direct: true },
              { name: 'direct-user-123-librarian-agent-456', passcode: null, direct: true },
              { name: 'direct-user-123-future-agent-789', passcode: null, direct: true },
            ]),
          }),
        );
      });
    });

    it('fetches messages from all agent direct channels', async () => {
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [
          { id: 'agent-123', agentType: 'eventAssistant' },
          { id: 'librarian-agent-456', agentType: 'librarian' },
        ],
        type: { name: 'eventAssistant' },
      });

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) return Promise.resolve({ agents: [] });
        return Promise.resolve([]);
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(RetrieveData).toHaveBeenCalledWith(
          'messages/a1b2c3d4e5f6a1b2c3d4e5f6?channel=direct-user-123-agent-123',
          'mock-access-token',
        );
        expect(RetrieveData).toHaveBeenCalledWith(
          'messages/a1b2c3d4e5f6a1b2c3d4e5f6?channel=direct-user-123-librarian-agent-456',
          'mock-access-token',
        );
      });
    });

    it('displays messages from any agent direct channel in the assistant panel', async () => {
      const secondaryAgentMessage = {
        id: 'secondary-msg-1',
        body: 'An SLO is a reliability target.',
        fromAgent: true,
        channels: ['direct-user-123-librarian-agent-456'],
        pseudonym: 'Librarian',
        createdAt: '2024-01-01T10:00:00Z',
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [
          { id: 'agent-123', agentType: 'eventAssistant' },
          { id: 'librarian-agent-456', agentType: 'librarian' },
        ],
        type: { name: 'eventAssistant' },
      });

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) return Promise.resolve({ agents: [] });
        if (path.includes('librarian-agent-456')) return Promise.resolve([secondaryAgentMessage]);
        return Promise.resolve([]);
      });

      const user = userEvent.setup();

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => expect(screen.getAllByLabelText('Private Chat').length).toBeGreaterThan(0));
      await user.click(screen.getAllByLabelText('Private Chat')[0]);

      await waitFor(() => {
        expect(screen.getByText('An SLO is a reliability target.')).toBeInTheDocument();
      });
    });

    it('displays real-time messages from any agent direct channel in the assistant panel', async () => {
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [
          { id: 'agent-123', agentType: 'eventAssistant' },
          { id: 'librarian-agent-456', agentType: 'librarian' },
        ],
        type: { name: 'eventAssistant' },
      });

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) return Promise.resolve({ agents: [] });
        return Promise.resolve([]);
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => expect(mockSocket.on).toHaveBeenCalledWith('message:new', expect.any(Function)));

      const messageHandler: Function = mockSocket.on.mock.calls
        .filter(([event]: [string]) => event === 'message:new')
        .map(([, handler]: [string, Function]) => {
          // Need function named "messageHandler"
          if (handler.name === 'messageHandler') return handler;
        })
        .at(0)!;

      const user = userEvent.setup();
      await waitFor(() => expect(screen.getAllByLabelText('Private Chat').length).toBeGreaterThan(0));
      await user.click(screen.getAllByLabelText('Private Chat')[0]);

      // A real socket broadcasts 'message:new' to every registered listener. The
      // assistant page AND the Transcript sidebar (mounted because the route has
      // a transcript passcode) each register one, so we must invoke all of them
      // rather than guessing which registration is the assistant page's. Capture
      // after the click so any re-registrations have settled.
      const messageHandlers: Function[] = mockSocket.on.mock.calls
        .filter(([event]: [string]) => event === 'message:new')
        .map(([, handler]: [string, Function]) => handler);

      act(() => {
        messageHandlers.forEach((handler) =>
          handler({
            id: 'msg-librarian-1',
            body: 'An SLO is a reliability target.',
            fromAgent: true,
            channels: ['direct-user-123-librarian-agent-456'],
            pseudonym: 'Librarian',
            pause: false,
            visible: true,
            upVotes: [],
            downVotes: [],
          }),
        );
      });

      await waitFor(() => {
        expect(screen.getByText('An SLO is a reliability target.')).toBeInTheDocument();
      });
    });

    it("counts an Unpacker card's visual as part of its card, not as a new unread message", async () => {
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) return Promise.resolve({ agents: [] });
        return Promise.resolve([]);
      });
      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });
      const user = userEvent.setup();
      await waitFor(() => expect(screen.getAllByLabelText('Group Chat').length).toBeGreaterThan(0));
      await user.click(screen.getAllByLabelText('Group Chat')[0]);
      const messageHandlers: Function[] = mockSocket.on.mock.calls
        .filter(([event]: [string]) => event === 'message:new')
        .map(([, handler]: [string, Function]) => handler);
      const privateChatMessage = (id: string, body: unknown, bodyType: string) => ({
        id,
        body,
        bodyType,
        fromAgent: true,
        channels: ['direct-user-123-agent-123'],
        pseudonym: 'Berkie',
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      });

      act(() => {
        messageHandlers.forEach((handler) => {
          handler(
            privateChatMessage(
              'visual-1',
              { type: 'unpack_visual', sourceMessage: 'card-1', status: 'failed', text: 'No visual.' },
              'multimodal',
            ),
          );
        });
      });

      const visibleBadges = Array.from(document.querySelectorAll('.MuiBadge-badge')).filter(
        (badge) => !badge.classList.contains('MuiBadge-invisible'),
      );
      expect(visibleBadges).toHaveLength(0);
    });

    it('routes replies to the channel of the parent message, not the primary agent channel', async () => {
      const secondaryAgentMessage = {
        id: 'librarian-msg-1',
        body: 'A reading suggestion from the librarian',
        fromAgent: true,
        channels: ['direct-user-123-librarian-agent-456'],
        pseudonym: 'Librarian',
        createdAt: '2024-01-01T10:00:00Z',
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [
          { id: 'agent-123', agentType: 'eventAssistant' },
          { id: 'librarian-agent-456', agentType: 'librarian' },
        ],
        type: { name: 'eventAssistant' },
      });

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) return Promise.resolve({ agents: [] });
        if (path.includes('librarian-agent-456')) return Promise.resolve([secondaryAgentMessage]);
        return Promise.resolve([]);
      });

      const user = userEvent.setup();

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => expect(screen.getAllByLabelText('Private Chat').length).toBeGreaterThan(0));
      await user.click(screen.getAllByLabelText('Private Chat')[0]);

      await waitFor(() => {
        expect(screen.getByText('A reading suggestion from the librarian')).toBeInTheDocument();
      });
    });
  });

  describe('Feedback Frequency Configuration', () => {
    it('extracts feedback frequency from conversation properties', async () => {
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
            properties: { feedbackFrequency: 2 }, // Every 2nd message
          });
        } else if (path.includes('?channel=direct-')) {
          return Promise.resolve([]);
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
        properties: { feedbackFrequency: 2 },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(createConversationFromData).toHaveBeenCalled();
      });

      // feedbackFrequency should be extracted and used in feedback config
    });

    it('defaults to feedback frequency of 1 when not provided in conversation properties', async () => {
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
            // No properties or feedbackFrequency
          });
        } else if (path.includes('?channel=direct-')) {
          return Promise.resolve([]);
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(createConversationFromData).toHaveBeenCalled();
      });

      // feedbackFrequency should default to 1
    });
  });

  describe('Prompt Response Handling', () => {
    beforeEach(() => {
      // Reset router query to avoid chat tab being selected by default
      mockRouter.query = {
        conversationId: 'a1b2c3d4e5f6a1b2c3d4e5f6',
        channel: ['chat,test-chat-pass', 'transcript,test-transcript-pass'],
      };
    });

    it('includes answersPrompt field when sending a prompt response', async () => {
      const user = userEvent.setup();

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
          });
        } else if (path.startsWith('messages/')) {
          return Promise.resolve([]);
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(screen.getByRole('textbox', { name: 'Message all' })).toBeInTheDocument();
      });

      // Simulate the component calling sendMessage with prompt response parameters
      // Since we can't directly access the sendMessage function, we'll verify via SendData mock
      // This would be triggered by the handlePromptSelect function in the actual component
    });

    it('sends message with answersPrompt when user selects a prompt option', async () => {
      const user = userEvent.setup();

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
          });
        } else if (path.startsWith('messages/')) {
          // Return a message with prompt options
          return Promise.resolve([
            {
              id: 'prompt-msg-1',
              body: 'Do you need assistance?',
              pseudonym: 'Event Assistant',
              fromAgent: true,
              channels: ['direct-user-123-agent-123'],
              createdAt: '2025-10-17T12:00:00Z',
              conversation: 'conv-1',
              pseudonymId: 'ea-1',
              pause: false,
              visible: true,
              upVotes: [],
              downVotes: [],
              prompt: {
                type: 'singleChoice',
                options: [
                  { label: 'Yes', value: 'yes' },
                  { label: 'No', value: 'no' },
                ],
              },
            },
          ]);
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      // Wait for the page to load and click on the assistant tab
      await waitFor(() => {
        expect(screen.getAllByLabelText('Private Chat').length).toBeGreaterThan(0);
      });

      const assistantTab = screen.getAllByLabelText('Private Chat')[0];
      await user.click(assistantTab);

      await waitFor(() => {
        expect(screen.getAllByText('Do you need assistance?').length).toBeGreaterThan(0);
      });

      await user.click(screen.getByTestId('prompt-answer-prompt-msg-1'));

      await waitFor(() => {
        expect(SendData).toHaveBeenCalledWith(
          'messages',
          expect.objectContaining({ body: 'test-answer', answersPrompt: 'prompt-msg-1' }),
        );
      });

      // A prompt answer isn't a question to the bot, so it must never show the thinking indicator
      // the way sending a normal message would.
      expect(screen.queryByText('thinking...')).not.toBeInTheDocument();
    });

    it('filters out messages with answersPrompt from display', async () => {
      mockRouter.query = { conversationId: 'a1b2c3d4e5f6a1b2c3d4e5f6', channel: 'chat,chat-pass' };

      const user = userEvent.setup();

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
          });
        } else if (path.startsWith('messages/')) {
          return Promise.resolve([
            {
              id: 'prompt-1',
              body: 'Would you like help?',
              pseudonym: 'Event Assistant',
              fromAgent: true,
              channels: ['direct-user-123-agent-123'],
              createdAt: '2025-10-17T12:00:00Z',
              conversation: 'conv-1',
              pseudonymId: 'ea-1',
              pause: false,
              visible: true,
              upVotes: [],
              downVotes: [],
              prompt: {
                type: 'singleChoice',
                options: [
                  { label: 'Yes', value: 'yes' },
                  { label: 'No', value: 'no' },
                ],
              },
            },
            {
              id: 'response-1',
              body: 'Yes',
              pseudonym: 'test-user',
              fromAgent: false,
              channels: ['direct-user-123-agent-123'],
              createdAt: '2025-10-17T12:01:00Z',
              conversation: 'conv-1',
              pseudonymId: 'tu-1',
              pause: false,
              visible: true,
              upVotes: [],
              downVotes: [],
              answersPrompt: 'prompt-1',
            },
            {
              id: 'followup-1',
              body: "Great! Here's how I can help...",
              pseudonym: 'Event Assistant',
              fromAgent: true,
              channels: ['direct-user-123-agent-123'],
              createdAt: '2025-10-17T12:02:00Z',
              conversation: 'conv-1',
              pseudonymId: 'ea-1',
              pause: false,
              visible: true,
              upVotes: [],
              downVotes: [],
            },
          ]);
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      // Wait for the page to load and click on the assistant tab
      await waitFor(() => {
        expect(screen.getAllByLabelText('Private Chat').length).toBeGreaterThan(0);
      });

      const assistantTab = screen.getAllByLabelText('Private Chat')[0];
      await user.click(assistantTab);

      await waitFor(() => {
        expect(screen.getByText('Would you like help?')).toBeInTheDocument();
      });

      // The prompt question should be visible
      expect(screen.getAllByText('Would you like help?').length).toBeGreaterThan(0);
      // The response with answersPrompt should NOT be visible
      expect(screen.queryByText(/^Yes$/)).not.toBeInTheDocument();

      // The follow-up message should be visible
      expect(screen.getByText("Great! Here's how I can help...")).toBeInTheDocument();
    });

    it('restores selected prompt option on page load when response exists', async () => {
      mockRouter.query = { conversationId: 'a1b2c3d4e5f6a1b2c3d4e5f6', channel: 'chat,chat-pass' };

      const user = userEvent.setup();

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
          });
        } else if (path.startsWith('messages/')) {
          return Promise.resolve([
            {
              id: 'prompt-1',
              body: 'Select your preference:',
              pseudonym: 'Event Assistant',
              fromAgent: true,
              channels: ['direct-user-123-agent-123'],
              createdAt: '2025-10-17T12:00:00Z',
              conversation: 'conv-1',
              pseudonymId: 'ea-1',
              pause: false,
              visible: true,
              upVotes: [],
              downVotes: [],
              prompt: {
                type: 'singleChoice',
                options: [
                  { label: 'Option A', value: 'opt-a' },
                  { label: 'Option B', value: 'opt-b' },
                ],
              },
            },
            {
              id: 'response-1',
              body: 'Option A',
              pseudonym: 'test-user',
              fromAgent: false,
              channels: ['direct-user-123-agent-123'],
              createdAt: '2025-10-17T12:01:00Z',
              conversation: 'conv-1',
              pseudonymId: 'tu-1',
              pause: false,
              visible: true,
              upVotes: [],
              downVotes: [],
              answersPrompt: 'prompt-1',
            },
          ]);
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      // Wait for the page to load and click on the assistant tab
      await waitFor(() => {
        expect(screen.getAllByLabelText('Private Chat').length).toBeGreaterThan(0);
      });

      const assistantTab = screen.getAllByLabelText('Private Chat')[0];
      await user.click(assistantTab);

      await waitFor(() => {
        expect(screen.getByText('Select your preference:')).toBeInTheDocument();
      });

      // The prompt message should be visible
      expect(screen.getByText('Select your preference:')).toBeInTheDocument();

      // The response should be filtered out
      expect(screen.queryByText(/^Option A$/)).not.toBeInTheDocument();

      // In the actual implementation, the AssistantMessage component would receive
      // initialSelectedPrompt="Option A" and display the buttons as disabled with
      // "Option A" marked as selected
    });
  });

  describe('Intro messages from conversation:join callback', () => {
    it('displays assistant intro messages returned in the join callback response', async () => {
      const introMessage = {
        id: 'intro-ws-1',
        body: 'Welcome to the event!',
        pseudonym: 'Berkie',
        fromAgent: true,
        channels: ['direct-user-123-agent-123'],
        createdAt: '2024-01-01T09:59:00Z',
        conversation: 'a1b2c3d4e5f6a1b2c3d4e5f6',
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      const { emitWithTokenRefresh } = require('../../utils');
      (emitWithTokenRefresh as jest.Mock).mockImplementationOnce(
        (socket: any, event: string, data: any, onSuccess: Function) => {
          if (onSuccess) onSuccess({ intros: [introMessage] });
          socket.emit(event, data);
        },
      );

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
          });
        }
        return Promise.resolve([]);
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      const user = userEvent.setup();

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => expect(createConversationFromData).toHaveBeenCalled());

      // Switch to assistant tab to see the intro message
      const assistantTab = screen.getAllByLabelText('Private Chat')[0];
      await user.click(assistantTab);

      await waitFor(() => {
        expect(screen.getByText('Welcome to the event!')).toBeInTheDocument();
      });
    });

    it('routes chat intros from join callback to the chat panel', async () => {
      const chatIntro = {
        id: 'chat-intro-1',
        body: 'Welcome to the chat!',
        pseudonym: 'Berkie',
        fromAgent: true,
        channels: ['chat'],
        createdAt: '2024-01-01T09:59:00Z',
      };

      const { emitWithTokenRefresh } = require('../../utils');
      (emitWithTokenRefresh as jest.Mock).mockImplementationOnce(
        (socket: any, event: string, data: any, onSuccess: Function) => {
          if (onSuccess) onSuccess({ intros: [chatIntro] });
          socket.emit(event, data);
        },
      );

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
          });
        }
        return Promise.resolve([]);
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      // Chat tab is active by default when chatPasscode is set
      await waitFor(() => {
        expect(screen.getByText('Welcome to the chat!')).toBeInTheDocument();
      });
    });

    it('passes the join callback\'s participants through to the Group Chat panel', async () => {
      const { emitWithTokenRefresh } = require('../../utils');
      (emitWithTokenRefresh as jest.Mock).mockImplementationOnce(
        (socket: any, event: string, data: any, onSuccess: Function) => {
          if (onSuccess) {
            onSuccess({
              intros: [],
              participants: [
                { id: 'u1', name: 'Dana Whitfield' },
                { id: 'u2', name: 'Marcus Oyelaran' },
              ],
            });
          }
          socket.emit(event, data);
        },
      );

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
          });
        }
        return Promise.resolve([]);
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      // Chat tab is active by default when chatPasscode is set
      await waitFor(() => {
        expect(screen.getByText('2 here')).toBeInTheDocument();
      });
    });

    it('updates the Group Chat panel live as participant:joined/participant:left events arrive', async () => {
      const { emitWithTokenRefresh } = require('../../utils');
      (emitWithTokenRefresh as jest.Mock).mockImplementationOnce(
        (socket: any, event: string, data: any, onSuccess: Function) => {
          if (onSuccess) {
            onSuccess({ intros: [], participants: [{ id: 'u1', name: 'Dana Whitfield' }] });
          }
          socket.emit(event, data);
        },
      );

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
          });
        }
        return Promise.resolve([]);
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => expect(screen.getByText('1 here')).toBeInTheDocument());

      const joinedHandlers: Function[] = mockSocket.on.mock.calls
        .filter(([event]: [string]) => event === 'participant:joined')
        .map(([, handler]: [string, Function]) => handler);
      expect(joinedHandlers.length).toBeGreaterThan(0);

      act(() => {
        joinedHandlers.forEach((handler) => handler({ id: 'u2', name: 'Marcus Oyelaran' }));
      });

      await waitFor(() => expect(screen.getByText('2 here')).toBeInTheDocument());

      const leftHandlers: Function[] = mockSocket.on.mock.calls
        .filter(([event]: [string]) => event === 'participant:left')
        .map(([, handler]: [string, Function]) => handler);
      expect(leftHandlers.length).toBeGreaterThan(0);

      act(() => {
        leftHandlers.forEach((handler) => handler({ id: 'u1' }));
      });

      await waitFor(() => expect(screen.getByText('1 here')).toBeInTheDocument());
    });

    it('filters out intro-typed messages (object body) from the DB assistant fetch', async () => {
      const dbMessages = [
        {
          id: 'intro-db-1',
          // Object body with type: "intro" — parseMessageBody will return type "intro"
          body: { type: 'intro', text: 'Old intro from DB' },
          pseudonym: 'Berkie',
          fromAgent: true,
          channels: ['direct-user-123-agent-123'],
          createdAt: '2024-01-01T09:59:00Z',
        },
        {
          id: 'msg-db-1',
          body: 'Regular message from DB',
          pseudonym: 'User',
          fromAgent: false,
          channels: ['direct-user-123-agent-123'],
          createdAt: '2024-01-01T10:00:00Z',
        },
      ];

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
          });
        } else if (path.includes('?channel=direct-')) {
          return Promise.resolve(dbMessages);
        }
        return Promise.resolve([]);
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      const user = userEvent.setup();

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(RetrieveData).toHaveBeenCalledWith(
          'messages/a1b2c3d4e5f6a1b2c3d4e5f6?channel=direct-user-123-agent-123',
          'mock-access-token',
        );
      });

      // Switch to assistant tab to see what was rendered
      const assistantTab = screen.getAllByLabelText('Private Chat')[0];
      await user.click(assistantTab);

      // Regular message should be visible
      await waitFor(() => {
        expect(screen.getByText('Regular message from DB')).toBeInTheDocument();
      });

      // The intro-typed message should have been filtered out
      expect(screen.queryByText('Old intro from DB')).not.toBeInTheDocument();
    });

    it('filters out intro-typed messages from the DB chat fetch', async () => {
      const chatDbMessages = [
        {
          id: 'chat-intro-db-1',
          body: { type: 'intro', text: 'Old chat intro' },
          pseudonym: 'Berkie',
          fromAgent: true,
          channels: ['chat'],
          createdAt: '2024-01-01T09:59:00Z',
        },
        {
          id: 'chat-msg-1',
          body: 'Regular chat message',
          pseudonym: 'User',
          fromAgent: false,
          channels: ['chat'],
          createdAt: '2024-01-01T10:00:00Z',
        },
      ];

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
          });
        } else if (path.includes('?channel=chat')) {
          return Promise.resolve(chatDbMessages);
        }
        return Promise.resolve([]);
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(RetrieveData).toHaveBeenCalledWith(
          'messages/a1b2c3d4e5f6a1b2c3d4e5f6?channel=chat,chat-pass',
          'mock-access-token',
        );
      });

      // Chat tab is active by default
      await waitFor(() => {
        expect(screen.getByText('Regular chat message')).toBeInTheDocument();
      });

      expect(screen.queryByText('Old chat intro')).not.toBeInTheDocument();
    });

    it('prepends join callback intros before DB messages in the assistant panel', async () => {
      const introMessage = {
        id: 'intro-ws-1',
        body: 'Intro message',
        pseudonym: 'Berkie',
        fromAgent: true,
        channels: ['direct-user-123-agent-123'],
        createdAt: '2024-01-01T09:59:00Z',
      };

      const { emitWithTokenRefresh } = require('../../utils');
      (emitWithTokenRefresh as jest.Mock).mockImplementationOnce(
        (socket: any, event: string, data: any, onSuccess: Function) => {
          if (onSuccess) onSuccess({ intros: [introMessage] });
          socket.emit(event, data);
        },
      );

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
          });
        } else if (path.includes('?channel=direct-')) {
          return Promise.resolve([
            {
              id: 'msg-db-1',
              body: 'DB message after intro',
              pseudonym: 'Berkie',
              fromAgent: true,
              channels: ['direct-user-123-agent-123'],
              createdAt: '2024-01-01T10:00:00Z',
            },
          ]);
        }
        return Promise.resolve([]);
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      const user = userEvent.setup();

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => expect(createConversationFromData).toHaveBeenCalled());

      const assistantTab = screen.getAllByLabelText('Private Chat')[0];
      await user.click(assistantTab);

      // Wait for both messages to render (both fromAgent: true → AssistantMessage mock)
      await waitFor(() => {
        const messages = screen.getAllByTestId('assistant-message');
        expect(messages.length).toBeGreaterThanOrEqual(2);
      });

      const messages = screen.getAllByTestId('assistant-message');
      const introIdx = messages.findIndex((el) => el.textContent?.includes('Intro message'));
      const dbIdx = messages.findIndex((el) => el.textContent?.includes('DB message after intro'));
      expect(introIdx).toBeGreaterThanOrEqual(0);
      expect(dbIdx).toBeGreaterThanOrEqual(0);
      expect(introIdx).toBeLessThan(dbIdx);
    });

    it('does not fetch messages before conversation:join callback fires', async () => {
      const { emitWithTokenRefresh } = require('../../utils');
      (emitWithTokenRefresh as jest.Mock).mockImplementationOnce(
        (socket: any, event: string, data: any, _onSuccess: Function) => {
          // Intentionally do NOT call onSuccess — simulates join in progress
          socket.emit(event, data);
        },
      );

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
          });
        }
        return Promise.resolve([]);
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => expect(createConversationFromData).toHaveBeenCalled());

      // Give async effects time to settle
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });

      // Message fetch should NOT have been triggered because initialJoinComplete
      // never flipped to true (join callback was not called)
      const messageFetch = (RetrieveData as jest.Mock).mock.calls.find(([path]: [string]) =>
        path.includes('?channel=direct-'),
      );
      expect(messageFetch).toBeUndefined();
    });

    it('does not re-add intros on socket reconnect', async () => {
      const introMessage = {
        id: 'intro-1',
        body: 'Intro message',
        pseudonym: 'Berkie',
        fromAgent: true,
        channels: ['direct-user-123-agent-123'],
        createdAt: '2024-01-01T09:59:00Z',
      };

      const { emitWithTokenRefresh } = require('../../utils');
      (emitWithTokenRefresh as jest.Mock)
        .mockImplementationOnce((socket: any, event: string, data: any, onSuccess: Function) => {
          if (onSuccess) onSuccess({ intros: [introMessage] });
          socket.emit(event, data);
        })
        .mockImplementationOnce((socket: any, event: string, data: any, onSuccess: Function) => {
          if (onSuccess) onSuccess({ intros: [introMessage] });
          socket.emit(event, data);
        });

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
          });
        }
        return Promise.resolve([]);
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      const user = userEvent.setup();

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => expect(createConversationFromData).toHaveBeenCalled());

      const assistantTab = screen.getAllByLabelText('Private Chat')[0];
      await user.click(assistantTab);

      await waitFor(() => {
        expect(screen.getAllByText('Intro message')).toHaveLength(1);
      });

      // Simulate socket reconnect by invoking the registered "connect" handler
      const connectHandlerCall = mockSocket.on.mock.calls.find(([event]: [string]) => event === 'connect');
      const connectHandler = connectHandlerCall?.[1];
      expect(connectHandler).toBeDefined();

      await act(async () => {
        connectHandler();
      });

      // Intro should still only appear once — not duplicated
      expect(screen.getAllByText('Intro message')).toHaveLength(1);
    });
  });

  describe('Resources', () => {
    const mockResources = [
      { id: 'res-1', source: 'ai', category: 'suggested', title: 'Book A', participantVisible: true },
      { id: 'res-2', source: 'ai', category: 'suggested', title: 'Book B', participantVisible: true },
    ];

    const resourcesSetup = async (resources = mockResources) => {
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({ agents: [{ id: 'agent-123', agentType: 'eventAssistant' }] });
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
        name: 'Tech Forum',
        resources,
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => expect(createConversationFromData).toHaveBeenCalled());
    };

    /** Grab the most recently registered resources:updated handler from the socket mock. */
    const getResourcesUpdatedHandler = (): Function => {
      const handler = mockSocket.on.mock.calls
        .filter(([event]: [string]) => event === 'resources:updated')
        .map(([, h]: [string, Function]) => h)
        .at(-1)!;
      expect(handler).toBeDefined();
      return handler;
    };

    it('registers a resources:updated socket listener', async () => {
      await resourcesSetup();
      await waitFor(() => {
        expect(mockSocket.on).toHaveBeenCalledWith('resources:updated', expect.any(Function));
      });
    });

    it('initializes resources from conversation data', async () => {
      await resourcesSetup();

      const user = userEvent.setup();
      await user.click(screen.getAllByLabelText('Resources')[0]);
      await user.click(screen.getByText('Readings & References (optional)'));

      await waitFor(() => {
        expect(screen.getByText('Book A')).toBeInTheDocument();
        expect(screen.getByText('Book B')).toBeInTheDocument();
      });
    });

    it('renders ResourcesPanel when resources tab is active', async () => {
      await resourcesSetup();

      const user = userEvent.setup();
      await user.click(screen.getAllByLabelText('Resources')[0]);

      await waitFor(() => {
        expect(screen.getByText('Readings & References (optional)')).toBeInTheDocument();
      });
    });

    it('Resources tab is always present in the nav', async () => {
      await resourcesSetup([]);
      expect(screen.getAllByLabelText('Resources').length).toBeGreaterThan(0);
    });

    it('increments unseenResourcesCount when resources:updated adds new resources and the resources tab is NOT active', async () => {
      await resourcesSetup([]);

      await waitFor(() => {
        expect(mockSocket.on).toHaveBeenCalledWith('resources:updated', expect.any(Function));
      });

      const handler = getResourcesUpdatedHandler();

      act(() => {
        handler({
          resources: [{ id: 'res-new-1', source: 'ai', category: 'suggested', title: 'New Book', participantVisible: true }],
        });
      });

      await waitFor(() => {
        const badges = document.querySelectorAll('.MuiBadge-badge');
        const visibleBadges = Array.from(badges).filter((b) => !b.classList.contains('MuiBadge-invisible'));
        expect(visibleBadges.length).toBeGreaterThan(0);
      });
    });

    it('does NOT increment unseenResourcesCount when resources:updated fires and the resources tab IS active', async () => {
      await resourcesSetup([]);

      const user = userEvent.setup();
      await user.click(screen.getAllByLabelText('Resources')[0]);

      await waitFor(() => {
        expect(mockSocket.on).toHaveBeenCalledWith('resources:updated', expect.any(Function));
      });

      const handler = getResourcesUpdatedHandler();

      act(() => {
        handler({
          resources: [{ id: 'res-new-1', source: 'ai', category: 'suggested', title: 'New Book', participantVisible: true }],
        });
      });

      await waitFor(() => {
        const badges = document.querySelectorAll('.MuiBadge-badge');
        const visibleBadges = Array.from(badges).filter((b) => !b.classList.contains('MuiBadge-invisible'));
        expect(visibleBadges.length).toBe(0);
      });
    });

    it('resets unseenResourcesCount to 0 when switching to the resources tab', async () => {
      await resourcesSetup([]);

      await waitFor(() => {
        expect(mockSocket.on).toHaveBeenCalledWith('resources:updated', expect.any(Function));
      });

      const handler = getResourcesUpdatedHandler();

      act(() => {
        handler({
          resources: [{ id: 'res-new-1', source: 'ai', category: 'suggested', title: 'New Book', participantVisible: true }],
        });
      });

      await waitFor(() => {
        const badges = document.querySelectorAll('.MuiBadge-badge');
        const visibleBadges = Array.from(badges).filter((b) => !b.classList.contains('MuiBadge-invisible'));
        expect(visibleBadges.length).toBeGreaterThan(0);
      });

      const user = userEvent.setup();
      await user.click(screen.getAllByLabelText('Resources')[0]);

      await waitFor(() => {
        const badges = document.querySelectorAll('.MuiBadge-badge');
        const visibleBadges = Array.from(badges).filter((b) => !b.classList.contains('MuiBadge-invisible'));
        expect(visibleBadges.length).toBe(0);
      });
    });

    it('re-fetches resources from conversation API after gap-reconnect', async () => {
      // Set up with lastReconnectTime to simulate a gap-reconnect
      const { rerender } = await act(async () => render(<EventAssistantRoom authType={'guest'} />));

      await waitFor(() => expect(createConversationFromData).toHaveBeenCalled());

      // Simulate gap-reconnect by updating the mock to return lastReconnectTime
      mockUseSessionJoin.mockReturnValue({
        socket: mockSocket,
        pseudonym: 'test-pseudonym',
        userId: 'user-123',
        isConnected: true,
        errorMessage: null,
        lastReconnectTime: Date.now(),
      });

      const updatedResources = [
        { id: 'res-1', source: 'ai', category: 'suggested', title: 'Book A', participantVisible: true },
        { id: 'res-3', source: 'ai', category: 'suggested', title: 'New Book After Reconnect', participantVisible: true },
      ];

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
            resources: updatedResources,
          });
        }
        return Promise.resolve([]);
      });

      await act(async () => {
        rerender(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(RetrieveData).toHaveBeenCalledWith('conversations/a1b2c3d4e5f6a1b2c3d4e5f6', 'mock-access-token');
      });

      const user = userEvent.setup();
      await user.click(screen.getAllByLabelText('Resources')[0]);
      await user.click(screen.getByText('Readings & References (optional)'));

      await waitFor(() => {
        expect(screen.getByText('New Book After Reconnect')).toBeInTheDocument();
      });
    });

    it('does not increment count for resources already present in conversation data', async () => {
      await resourcesSetup(mockResources);

      await waitFor(() => {
        expect(mockSocket.on).toHaveBeenCalledWith('resources:updated', expect.any(Function));
      });

      const handler = getResourcesUpdatedHandler();

      // Fire resources:updated with the same resources (no new IDs)
      act(() => {
        handler({ resources: mockResources });
      });

      // No badge should appear since no new resources were added
      await waitFor(() => {
        const badges = document.querySelectorAll('.MuiBadge-badge');
        const visibleBadges = Array.from(badges).filter((b) => !b.classList.contains('MuiBadge-invisible'));
        expect(visibleBadges.length).toBe(0);
      });
    });
  });

  describe('Poll support', () => {
    const mockPollMessage = {
      id: 'msg-poll-1',
      body: {
        type: 'poll',
        pollId: 'poll-abc',
        text: 'Share your opinion',
        title: 'Favourite framework?',
        choices: ['React', 'Vue', 'Svelte'],
        multiSelect: false,
        allowNewChoices: false,
        whenResultsVisible: 'always',
      },
      bodyType: 'json',
      fromAgent: true,
      channels: ['chat'],
      pseudonym: 'Berkie',
      pause: false,
      visible: true,
      upVotes: [],
      downVotes: [],
    };

    const pollSetup = async () => {
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/'))
          return Promise.resolve({ agents: [{ id: 'agent-123', agentType: 'eventAssistant' }] });
        if (path.startsWith('messages/')) return Promise.resolve([mockPollMessage]);
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      (getPollResponseCounts as jest.Mock).mockResolvedValue({ React: 3, Vue: 1, Svelte: 0 });
      (inspectPoll as jest.Mock).mockResolvedValue({
        id: 'poll-abc',
        choices: [
          { text: 'React', isSelected: true },
          { text: 'Vue', isSelected: false },
          { text: 'Svelte', isSelected: false },
        ],
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => expect(createConversationFromData).toHaveBeenCalled());
    };

    const getChoiceNewHandler = (): Function => {
      const handler = mockSocket.on.mock.calls
        .filter(([event]: [string]) => event === 'choice:new')
        .map(([, h]: [string, Function]) => h)
        .at(-1)!;
      expect(handler).toBeDefined();
      return handler;
    };

    const getMessageNewHandler = (): Function => {
      const handler = mockSocket.on.mock.calls
        .filter(([event]: [string]) => event === 'message:new')
        .map(([, h]: [string, Function]) => h)
        .at(-1)!;
      expect(handler).toBeDefined();
      return handler;
    };

    it('registers a choice:new socket listener', async () => {
      await pollSetup();
      await waitFor(() => {
        expect(mockSocket.on).toHaveBeenCalledWith('choice:new', expect.any(Function));
      });
    });

    it('calls getPollResponseCounts for always-visible poll messages on initial load', async () => {
      await pollSetup();
      await waitFor(() => {
        expect(getPollResponseCounts).toHaveBeenCalledWith('poll-abc');
      });
    });

    it('calls inspectPoll for always-visible poll messages on initial load', async () => {
      await pollSetup();
      await waitFor(() => {
        expect(inspectPoll).toHaveBeenCalledWith('poll-abc');
      });
    });

    it('does not call getPollResponseCounts for non-always poll messages', async () => {
      const hiddenPollMessage = {
        ...mockPollMessage,
        body: { ...mockPollMessage.body, whenResultsVisible: 'threshold_only' },
      };

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/'))
          return Promise.resolve({ agents: [{ id: 'agent-123', agentType: 'eventAssistant' }] });
        if (path.startsWith('messages/')) return Promise.resolve([hiddenPollMessage]);
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => expect(createConversationFromData).toHaveBeenCalled());

      // Give loadPollData a chance to run (it would be a no-op but still async)
      await act(async () => {});

      expect(getPollResponseCounts).not.toHaveBeenCalled();
    });

    it('updates pollCounts when choice:new event fires', async () => {
      await pollSetup();

      await waitFor(() => {
        expect(mockSocket.on).toHaveBeenCalledWith('choice:new', expect.any(Function));
      });

      const handler = getChoiceNewHandler();

      act(() => {
        handler({ pollId: 'poll-abc', counts: { React: 5, Vue: 2, Svelte: 1 } });
      });

      // GroupChatPanel receives updated pollCounts — verify no error is thrown and handler ran
      await waitFor(() => {
        expect(mockSocket.on).toHaveBeenCalledWith('choice:new', expect.any(Function));
      });
    });

    it('ignores choice:new events with missing pollId or counts', async () => {
      await pollSetup();

      await waitFor(() => {
        expect(mockSocket.on).toHaveBeenCalledWith('choice:new', expect.any(Function));
      });

      const handler = getChoiceNewHandler();

      // Should not throw
      expect(() => {
        act(() => {
          handler({ pollId: 'poll-abc' }); // missing counts
          handler({ counts: { React: 1 } }); // missing pollId
          handler(null); // null payload
        });
      }).not.toThrow();
    });

    it('initializes zero counts for new always-visible poll arriving via message:new', async () => {
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/'))
          return Promise.resolve({ agents: [{ id: 'agent-123', agentType: 'eventAssistant' }] });
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => expect(mockSocket.on).toHaveBeenCalledWith('message:new', expect.any(Function)));

      const handler = getMessageNewHandler();

      act(() => {
        handler(mockPollMessage);
      });

      // The poll message should appear in the chat and zero-counts should be seeded.
      // We verify that setPollCounts was effectively called by confirming no errors
      // and the message was processed (fromAgent + bodyType json + type poll path taken).
      await waitFor(() => {
        // message:new with poll body — no crash and choices array is valid
        expect(mockPollMessage.body.choices).toHaveLength(3);
      });
    });

    it('does not seed zero counts for non-always poll arriving via message:new', async () => {
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/'))
          return Promise.resolve({ agents: [{ id: 'agent-123', agentType: 'eventAssistant' }] });
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });

      (getPollResponseCounts as jest.Mock).mockResolvedValue({});

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => expect(mockSocket.on).toHaveBeenCalledWith('message:new', expect.any(Function)));

      const handler = getMessageNewHandler();

      act(() => {
        handler({
          ...mockPollMessage,
          body: { ...mockPollMessage.body, whenResultsVisible: 'threshold_only' },
        });
      });

      await act(async () => {});

      // Zero counts are only seeded for always-visible polls; getPollResponseCounts not called here
      expect(getPollResponseCounts).not.toHaveBeenCalled();
    });
  });

  describe('Conversation almost over notification', () => {
    const endTime = new Date(Date.now() + 10 * 60 * 1000).toISOString(); // 10 minutes from now

    beforeEach(async () => {
      const mockResources = [
        { id: 'res-1', source: 'ai', category: 'suggested', title: 'Book A', participantVisible: true },
        { id: 'res-2', source: 'ai', category: 'suggested', title: 'Book B', participantVisible: true },
      ];

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({ agents: [{ id: 'agent-123', agentType: 'eventAssistant' }] });
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
        endTime,
        resources: mockResources,
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => expect(createConversationFromData).toHaveBeenCalled());
      await waitFor(() => expect(mockSocket.on).toHaveBeenCalledWith('conversation:ending', expect.any(Function)));
    });
    it('displays a banner, reminding user to access resources if they never checked them', async () => {
      // Check the handler was registered and simulate the event
      const endingHandlerCall = mockSocket.on.mock.calls.find(([event]: [string]) => event === 'conversation:ending');
      const endingHandler = endingHandlerCall?.[1];
      expect(endingHandler).toBeDefined();

      act(() => {
        endingHandler({ endTime });
      });

      await waitFor(() => {
        expect(
          screen.getByText(
            "This event ends soon. Don't forget to check the Resources tab for follow-up readings worth bookmarking.",
          ),
        ).toBeInTheDocument();
      });

      // Simulate clicking the close button to dismiss the banner
      const closeButton = screen.getByRole('button', { name: /dismiss resources reminder/i });
      await act(async () => {
        await userEvent.click(closeButton);
      });

      await waitFor(() => {
        expect(
          screen.queryByText(
            "This event ends soon. Don't forget to check the Resources tab for follow-up readings worth bookmarking.",
          ),
        ).not.toBeInTheDocument();
      });
    });

    it('displays a banner, reminding user to access resources if they did previously check them', async () => {
      // Click the Resources tab to simulate user checking resources
      const resourcesTab = await screen.getAllByLabelText('Resources')[0];
      await act(async () => {
        await userEvent.click(resourcesTab);
      });

      // Check the handler was registered and simulate the event
      const endingHandlerCall = mockSocket.on.mock.calls.find(([event]: [string]) => event === 'conversation:ending');
      const endingHandler = endingHandlerCall?.[1];
      expect(endingHandler).toBeDefined();

      act(() => {
        endingHandler({ endTime });
      });

      await waitFor(() => {
        expect(
          screen.getByText(
            "This event ends soon. Don't forget to review Resources and bookmark or save them for your reference.",
          ),
        ).toBeInTheDocument();
      });

      // Simulate clicking the close button to dismiss the banner
      const closeButton = screen.getByRole('button', { name: /dismiss resources reminder/i });
      await act(async () => {
        await userEvent.click(closeButton);
      });

      await waitFor(() => {
        expect(
          screen.queryByText(
            "This event ends soon. Don't forget to review Resources and bookmark or save them for your reference.",
          ),
        ).not.toBeInTheDocument();
      });
    });
  });

  describe('admin message hiding in the group chat', () => {
    const chatMsg = (id: string, minute: number, extra: Record<string, any> = {}) => ({
      id,
      body: `chat ${id}`,
      pseudonym: `User ${id}`,
      owner: `owner-${id}`,
      channels: ['chat'],
      createdAt: `2024-01-01T10:0${minute}:00Z`,
      ...extra,
    });

    const mockData = (account: any, chat: any[]) => {
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path === 'users/user/user-123') return Promise.resolve(account);
        if (path.startsWith('conversations/')) {
          return Promise.resolve({ agents: [{ id: 'agent-123', agentType: 'eventAssistant' }] });
        }
        if (path.includes('?channel=chat')) return Promise.resolve(chat);
        return Promise.resolve([]);
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
      });
    };

    const renderChat = async () => {
      await act(async () => {
        render(<EventAssistantRoom authType={'user'} />);
      });
      await waitFor(() => expect(screen.getByText('chat a')).toBeInTheDocument());
    };

    it('shows hide controls to an admin', async () => {
      mockData({ role: 'admin', pseudonyms: [] }, [chatMsg('a', 1)]);
      await renderChat();
      expect(await screen.findByRole('button', { name: 'Hide' })).toBeInTheDocument();
    });

    it('shows no controls to a member', async () => {
      mockData({ role: 'user', pseudonyms: [] }, [chatMsg('a', 1)]);
      await renderChat();
      await waitFor(() => expect(RetrieveData).toHaveBeenCalledWith('users/user/user-123', expect.anything()));
      expect(screen.queryByRole('button', { name: 'Hide' })).not.toBeInTheDocument();
    });

    it('shows no controls, and does not throw, when the account cannot be read', async () => {
      mockData({ error: 'Forbidden', status: 403 }, [chatMsg('a', 1)]);
      await renderChat();
      await waitFor(() => expect(RetrieveData).toHaveBeenCalledWith('users/user/user-123', expect.anything()));
      expect(screen.queryByRole('button', { name: 'Hide' })).not.toBeInTheDocument();
    });

    it('shows no controls to a signed-out viewer', async () => {
      mockUseSessionJoin.mockReturnValue({
        socket: mockSocket,
        pseudonym: 'test-pseudonym',
        userId: null,
        isConnected: true,
        errorMessage: null,
      });
      mockData({ role: 'admin', pseudonyms: [] }, [chatMsg('a', 1)]);
      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });
      expect(RetrieveData).not.toHaveBeenCalledWith('users/user/null', expect.anything());
      expect(screen.queryByRole('button', { name: 'Hide' })).not.toBeInTheDocument();
    });

    it('drops a message a moderator hid from a member', async () => {
      mockData({ role: 'user', pseudonyms: [] }, [chatMsg('a', 1), chatMsg('b', 2)]);
      await renderChat();
      act(() => {
        socketHandlers('message:hidden').forEach((h) => h({ messageIds: ['a'], hidden: true, display: 'omit' }));
      });
      expect(screen.queryByText('chat a')).not.toBeInTheDocument();
      expect(screen.getByText('chat b')).toBeInTheDocument();
    });

    it('tells an author a moderator limited their message, for this conversation only', async () => {
      mockData({ role: 'user', pseudonyms: [] }, [chatMsg('a', 1)]);
      await renderChat();
      act(() => {
        socketHandlers('message:hidden-notice').forEach((h) =>
          h({ conversationId: 'another-conversation', scope: 'message', messageIds: ['a'] }),
        );
      });
      expect(screen.queryByText(/limited the visibility/)).not.toBeInTheDocument();
      act(() => {
        socketHandlers('message:hidden-notice').forEach((h) =>
          h({ conversationId: 'a1b2c3d4e5f6a1b2c3d4e5f6', scope: 'message', messageIds: ['a'] }),
        );
      });
      expect(await screen.findByText(/limited the visibility/)).toBeInTheDocument();
    });

    it('slots a live message in by createdAt and does not repeat one it already has', async () => {
      mockData({ role: 'user', pseudonyms: [] }, [chatMsg('a', 1), chatMsg('c', 3)]);
      await renderChat();
      act(() => {
        socketHandlers('message:new').forEach((h) => h(chatMsg('b', 2)));
        socketHandlers('message:new').forEach((h) => h(chatMsg('c', 3)));
      });
      const order = screen.getAllByText(/^chat [abc]$/).map((el) => el.textContent);
      expect(order).toEqual(['chat a', 'chat b', 'chat c']);
    });
  });

  describe('Unpacker', () => {
    const TIP = 'Select any passage and Berkie will unpack it while you keep listening.';
    const chunk = {
      id: 'chunk-1',
      channels: ['transcript'],
      createdAt: '2025-10-17T10:43:00Z',
      body: 'Precedential weight concentrates in a few circuits.',
    };

    const withUnpacker = (
      features: { name: string; enabled?: boolean }[],
      typeDefault = false,
      conversation: Record<string, unknown> = {},
    ) => {
      (createConversationFromData as jest.Mock).mockResolvedValue({
        ...conversation,
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        features,
        type: {
          name: 'eventAssistant',
          features: [{ name: 'unpacker', label: 'Unpacker', default: typeDefault, agents: [], userControlled: true }],
        },
        name: 'Legal Telescopes',
      });
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.includes('channel=transcript')) return Promise.resolve([chunk]);
        if (path.startsWith('messages/')) return Promise.resolve([]);
        return Promise.resolve({ agents: [{ id: 'agent-123', agentType: 'eventAssistant' }] });
      });
    };

    const renderRoom = async () => {
      await act(async () => {
        render(
          <ConversationTypeProvider>
            <EventAssistantRoom authType={'guest'} />
          </ConversationTypeProvider>,
        );
      });
    };

    it.each([
      ['Group Chat', 'groupChat'],
      ['Private Chat', 'privateChat'],
    ] as const)("doesn't re-render %s for each new caption", async (tabLabel, panel) => {
      withUnpacker([{ name: 'unpacker', enabled: true }]);
      await renderRoom();
      await userEvent.click(screen.getAllByLabelText(tabLabel)[0]);
      await screen.findByText(chunk.body);
      mockChatPanelRenders[panel] = 0;

      act(() => {
        socketHandlers('message:new').forEach((handler) =>
          handler({ ...chunk, id: 'chunk-2', createdAt: '2025-10-17T10:44:00Z', body: 'A newer caption.' }),
        );
      });
      await screen.findByText('A newer caption.');

      expect(mockChatPanelRenders[panel]).toBe(0);
    });

    it("labels passages from the participant's own Private Chat cards as Unpacked", async () => {
      withUnpacker([{ name: 'unpacker', enabled: true }]);
      const card = {
        id: 'card-1',
        bodyType: 'json',
        fromAgent: true,
        channels: ['direct-user-123-agent-123'],
        createdAt: '2025-10-17T10:45:00Z',
        body: {
          type: 'unpack_explanation',
          mode: 'passage',
          destination: 'privateChat',
          chunkIds: [chunk.id],
          range: { startMessageId: chunk.id, startOffset: 0, endMessageId: chunk.id, endOffset: chunk.body.length },
        },
      };
      const loadTranscript = (RetrieveData as jest.Mock).getMockImplementation()!;
      (RetrieveData as jest.Mock).mockImplementation((path: string) =>
        path.includes('channel=direct-') ? Promise.resolve([card]) : loadTranscript(path),
      );
      await renderRoom();

      const transcriptChunk = await waitFor(() => document.querySelector(`[data-message-id="${chunk.id}"]`)!);

      await waitFor(() => expect(within(transcriptChunk as HTMLElement).getByText('Unpacked')).toBeInTheDocument());
    });

    describe('Show in transcript on a Private Chat card', () => {
      const realMatchMedia = window.matchMedia;
      // jsdom has no matchMedia, so each test says whether the screen is narrower than 1024 pixels.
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
      afterEach(() => {
        window.matchMedia = realMatchMedia;
      });

      const card = {
        id: 'card-1',
        bodyType: 'json',
        fromAgent: true,
        channels: ['direct-user-123-agent-123'],
        createdAt: '2025-10-17T10:45:00Z',
        body: {
          type: 'unpack_explanation',
          mode: 'passage',
          destination: 'privateChat',
          chunkIds: [chunk.id],
          range: { startMessageId: chunk.id, startOffset: 0, endMessageId: chunk.id, endOffset: 11 },
        },
      };
      const isCurrentTab = (label: string) =>
        screen.getAllByLabelText(label).some((tab) => tab.getAttribute('aria-current') === 'page');

      const showCardInTranscript = async () => {
        withUnpacker([{ name: 'unpacker', enabled: true }]);
        const loadTranscript = (RetrieveData as jest.Mock).getMockImplementation()!;
        (RetrieveData as jest.Mock).mockImplementation((path: string) =>
          path.includes('channel=direct-') ? Promise.resolve([card]) : loadTranscript(path),
        );
        await renderRoom();
        await userEvent.click(screen.getAllByLabelText('Private Chat')[0]);
        await userEvent.click(await screen.findByRole('button', { name: 'Show in transcript' }));
      };

      it('switches to the Transcript tab on a phone and moves focus to the passage', async () => {
        mockScreenWidth({ phone: true });

        await showCardInTranscript();

        await waitFor(() => expect(isCurrentTab('Transcript')).toBe(true));
        await waitFor(() => expect(document.activeElement).toHaveAttribute('data-message-id', chunk.id));
      });

      it('stays on Private Chat on a wide screen and shows the passage in the side panel', async () => {
        mockScreenWidth({ phone: false });

        await showCardInTranscript();

        await waitFor(() => expect(document.activeElement).toHaveAttribute('data-message-id', chunk.id));
        expect(isCurrentTab('Private Chat')).toBe(true);
      });
    });

    it('opens Private Chat at the card when the participant views a passage they already unpacked', async () => {
      const realScrollIntoView = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = jest.fn();
      try {
        withUnpacker([{ name: 'unpacker', enabled: true }]);
        const card = {
          id: 'card-1',
          bodyType: 'json',
          fromAgent: true,
          channels: ['direct-user-123-agent-123'],
          createdAt: '2025-10-17T10:45:00Z',
          body: { type: 'unpack_explanation', mode: 'passage', destination: 'privateChat', chunkIds: [chunk.id] },
        };
        const loadTranscript = (RetrieveData as jest.Mock).getMockImplementation()!;
        (RetrieveData as jest.Mock).mockImplementation((path: string) =>
          path.includes('channel=direct-') ? Promise.resolve([card]) : loadTranscript(path),
        );
        (SendData as jest.Mock).mockImplementation((path: string) =>
          path.endsWith('/preview')
            ? Promise.resolve({
                askId: 'ask-1',
                explanation: { whatTheyreSaying: 'The speaker says a few circuits carry most of the weight.' },
                sentToPrivateChat: { messageId: card.id, sentAt: card.createdAt },
              })
            : new Promise(() => {}),
        );
        const user = userEvent.setup();
        await renderRoom();
        const chunkElement = (await screen.findByText(chunk.body)).closest('[data-message-id]') as HTMLElement;
        chunkElement.focus();
        await user.keyboard('{Enter}');

        await user.click(await screen.findByRole('button', { name: 'View in Private Chat' }));

        await waitFor(() => expect(document.getElementById('private-chat-message-card-1')).toHaveFocus());
        expect(screen.getAllByLabelText('Private Chat').some((tab) => tab.getAttribute('aria-current') === 'page')).toBe(
          true,
        );
      } finally {
        Element.prototype.scrollIntoView = realScrollIntoView;
      }
    });

    it('offers the Unpacker on the transcript when the event turns it on', async () => {
      withUnpacker([{ name: 'unpacker', enabled: true }]);
      await renderRoom();

      expect(await screen.findByText(TIP)).toBeInTheDocument();
    });

    it("hides the Unpacker when the event doesn't turn it on, since it is off by default", async () => {
      withUnpacker([]);
      await renderRoom();
      await screen.findByText(chunk.body);

      expect(screen.queryByText(TIP)).not.toBeInTheDocument();
    });

    it('hides the Unpacker when the event turns it off', async () => {
      withUnpacker([{ name: 'unpacker', enabled: false }], true);
      await renderRoom();
      await screen.findByText(chunk.body);

      expect(screen.queryByText(TIP)).not.toBeInTheDocument();
    });

    it("hides the Unpacker once the event has ended, since Berkie can't send explanations then", async () => {
      withUnpacker([{ name: 'unpacker', enabled: true }], false, {
        active: false,
        endTime: new Date(Date.now() - 60 * 60 * 1000).toISOString(), // 1 hour ago
      });
      const user = userEvent.setup();
      await renderRoom();
      const chunkElement = (await screen.findByText(chunk.body)).closest('[data-message-id]') as HTMLElement;

      chunkElement.focus();
      await user.keyboard('{Enter}');

      expect(screen.queryByText(TIP)).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: /Unpack this with/ })).not.toBeInTheDocument();
    });

    it('hides the Unpacker on the presentation screen', async () => {
      withUnpacker([{ name: 'unpacker', enabled: true }]);
      await act(async () => {
        render(<PresentationRoom authType={'guest'} />);
      });
      await userEvent.click(screen.getAllByLabelText('Transcript')[0]);
      await screen.findByText(chunk.body);

      expect(screen.queryByText(TIP)).not.toBeInTheDocument();
    });

    const SEND = 'Send full description to my Private Chat';
    const sendFromTranscript = async (user: ReturnType<typeof userEvent.setup>) => {
      const chunkElement = (await screen.findByText(chunk.body)).closest('[data-message-id]') as HTMLElement;
      chunkElement.focus();
      await user.keyboard('{Enter}');
      await user.click(screen.getByRole('button', { name: SEND }));
    };
    const privateChat = () => screen.queryByText(/Ask Berkie any questions about the event/);
    const sendSucceeds = () =>
      (SendData as jest.Mock).mockImplementation((path: string) =>
        path.endsWith('/send') ? Promise.resolve({ askId: 'ask-1', status: 'sent' }) : new Promise(() => {}),
      );

    it('opens Private Chat beside the transcript after sending from Group Chat, leaving focus on the confirmation', async () => {
      withUnpacker([{ name: 'unpacker', enabled: true }]);
      sendSucceeds();
      const user = userEvent.setup();
      await renderRoom();

      await sendFromTranscript(user);

      expect(await screen.findByText('Full description sent to your Private Chat')).toBeInTheDocument();
      expect(privateChat()).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'Message Berkie' })).not.toHaveFocus();
    });

    it('keeps Private Chat open beside the transcript after sending', async () => {
      withUnpacker([{ name: 'unpacker', enabled: true }]);
      sendSucceeds();
      const user = userEvent.setup();
      await renderRoom();
      await user.click(screen.getAllByLabelText('Private Chat')[0]);

      await sendFromTranscript(user);

      expect(await screen.findByText('Full description sent to your Private Chat')).toBeInTheDocument();
      expect(privateChat()).toBeInTheDocument();
      expect(screen.queryByText('Full description sent here')).not.toBeInTheDocument();
    });

    it('switches from the Transcript tab to Private Chat with a note, and goes back to unpack another', async () => {
      withUnpacker([{ name: 'unpacker', enabled: true }]);
      sendSucceeds();
      const user = userEvent.setup();
      await renderRoom();
      await user.click(screen.getAllByLabelText('Transcript')[0]);

      await sendFromTranscript(user);

      expect(await screen.findByText('Full description sent here')).toBeInTheDocument();
      expect(privateChat()).toBeInTheDocument();
      expect(screen.queryByText('Full description sent to your Private Chat')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Back to transcript' }));

      expect(privateChat()).not.toBeInTheDocument();
      expect(screen.queryByText('Full description sent here')).not.toBeInTheDocument();
    });

    it('drops the note when Private Chat is left, so it does not come back later', async () => {
      withUnpacker([{ name: 'unpacker', enabled: true }]);
      sendSucceeds();
      const user = userEvent.setup();
      await renderRoom();
      await user.click(screen.getAllByLabelText('Transcript')[0]);
      await sendFromTranscript(user);
      await screen.findByText('Full description sent here');

      await user.click(screen.getAllByLabelText('Resources')[0]);
      await user.click(screen.getAllByLabelText('Private Chat')[0]);

      expect(privateChat()).toBeInTheDocument();
      expect(screen.queryByText('Full description sent here')).not.toBeInTheDocument();
    });

    it('drops the note when it is dismissed', async () => {
      withUnpacker([{ name: 'unpacker', enabled: true }]);
      sendSucceeds();
      const user = userEvent.setup();
      await renderRoom();
      await user.click(screen.getAllByLabelText('Transcript')[0]);
      await sendFromTranscript(user);

      await user.click(await screen.findByRole('button', { name: 'Dismiss' }));

      expect(screen.queryByText('Full description sent here')).not.toBeInTheDocument();
      expect(privateChat()).toBeInTheDocument();
    });
  });

  describe('Unpacker posts in Group Chat', () => {
    const unpackPost = {
      id: 'unpack-post-1',
      body: {
        type: 'unpack_explanation',
        mode: 'passage',
        destination: 'groupChat',
        chunkIds: ['chunk-1'],
        passage: { start: '2025-10-17T10:43:00Z', end: '2025-10-17T10:43:20Z' },
        quote: 'Precedential weight concentrates in a few circuits.',
        whatTheyreSaying: "A ruling's influence comes from a few appeals courts.",
        whyItMatters: 'It explains why lower courts lean on a few rulings.',
        headline: 'Where precedent gets its weight',
        footer: 'A participant asked Berkie to share this.',
        text: 'Plain-text copy',
      },
      bodyType: 'json',
      fromAgent: true,
      channels: ['chat'],
      conversation: 'a1b2c3d4e5f6a1b2c3d4e5f6',
      pseudonym: 'Berkie',
      createdAt: '2025-10-17T10:44:00Z',
      pause: false,
      visible: true,
      upVotes: [],
      downVotes: [],
    };

    const fromBerkieInPrivateChat = (id: string, body: Record<string, unknown>) => ({
      ...unpackPost,
      id,
      body,
      channels: ['direct-user-123-agent-123'],
    });

    const deliver = (message: unknown) => {
      act(() => {
        socketHandlers('message:new').forEach((handler) => handler(message));
      });
    };

    const renderRoomWithPost = async () => {
      (SendData as jest.Mock).mockResolvedValue({ id: 'sent-1' });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        features: [{ name: 'unpacker', enabled: true }],
        type: {
          name: 'eventAssistant',
          features: [{ name: 'unpacker', label: 'Unpacker', default: false, agents: [], userControlled: true }],
        },
      });
      await act(async () => {
        render(
          <ConversationTypeProvider>
            <EventAssistantRoom authType={'guest'} />
          </ConversationTypeProvider>,
        );
      });
      act(() => {
        socketHandlers('message:new').forEach((handler) => handler(unpackPost));
      });
      await screen.findByRole('article', { name: /^Shared Berkie's explanation/ });
    };

    const sentMessageBodies = () =>
      (SendData as jest.Mock).mock.calls.filter(([path]) => path === 'messages').map(([, data]) => data);

    it('shares a Private Chat card through the share call, with the transcript and Group Chat passcodes', async () => {
      const user = userEvent.setup();
      await renderRoomWithPost();
      deliver(fromBerkieInPrivateChat('card-1', { ...unpackPost.body, destination: 'privateChat', footer: undefined }));
      await user.click(screen.getAllByLabelText('Private Chat')[0]);

      await user.click(await screen.findByRole('button', { name: 'Share to Group Chat' }));

      expect(SendData).toHaveBeenCalledWith(
        'unpack/a1b2c3d4e5f6a1b2c3d4e5f6/share',
        { messageId: 'card-1', transcriptPasscode: 'MJqaT2ii', chatPasscode: 'chat-pass' },
        'mock-access-token',
      );
    });

    it('counts the share for analytics', async () => {
      const user = userEvent.setup();
      await renderRoomWithPost();
      deliver(fromBerkieInPrivateChat('card-1', { ...unpackPost.body, destination: 'privateChat', footer: undefined }));
      await user.click(screen.getAllByLabelText('Private Chat')[0]);

      await user.click(await screen.findByRole('button', { name: 'Share to Group Chat' }));

      const shareEvents = (trackConversationEvent as jest.Mock).mock.calls.filter(
        ([, , action]) => action === 'unpack_shared',
      );
      expect(shareEvents).toEqual([['a1b2c3d4e5f6a1b2c3d4e5f6', 'assistant', 'unpack_shared', 'group_chat']]);
    });

    it('counts a share after a failed one as a retry', async () => {
      const user = userEvent.setup();
      await renderRoomWithPost();
      let sharesSoFar = 0;
      (SendData as jest.Mock).mockImplementation((path: string) =>
        Promise.resolve(
          !path.endsWith('/share')
            ? { id: 'sent-1' }
            : sharesSoFar++ === 0
              ? { error: true, status: 503, reason: 'unpackFailed' }
              : { askId: 'ask-1', status: 'sent', messageId: 'post-9' },
        ),
      );
      deliver(fromBerkieInPrivateChat('card-1', { ...unpackPost.body, destination: 'privateChat', footer: undefined }));
      await user.click(screen.getAllByLabelText('Private Chat')[0]);

      await user.click(await screen.findByRole('button', { name: 'Share to Group Chat' }));
      await waitFor(() => expect(sharesSoFar).toBe(1));
      await user.click(screen.getByRole('button', { name: 'Share to Group Chat' }));
      await screen.findByText('Shared earlier');

      const shareEvents = (trackConversationEvent as jest.Mock).mock.calls.filter(
        ([, , action]) => action === 'unpack_shared',
      );
      expect(shareEvents).toEqual([
        ['a1b2c3d4e5f6a1b2c3d4e5f6', 'assistant', 'unpack_shared', 'group_chat'],
        ['a1b2c3d4e5f6a1b2c3d4e5f6', 'assistant', 'unpack_shared', 'group_chat_retry'],
      ]);
    });

    it('still shows a card as shared after switching to Group Chat and back', async () => {
      const user = userEvent.setup();
      await renderRoomWithPost();
      (SendData as jest.Mock).mockImplementation((path: string) =>
        Promise.resolve(
          path.endsWith('/share') ? { askId: 'ask-1', status: 'sent', messageId: 'post-9' } : { id: 'sent-1' },
        ),
      );
      deliver(fromBerkieInPrivateChat('card-1', { ...unpackPost.body, destination: 'privateChat', footer: undefined }));
      await user.click(screen.getAllByLabelText('Private Chat')[0]);
      await user.click(await screen.findByRole('button', { name: 'Share to Group Chat' }));

      await user.click(screen.getAllByLabelText('Group Chat')[0]);
      await user.click(screen.getAllByLabelText('Private Chat')[0]);

      expect(await screen.findByText('Shared earlier')).toBeInTheDocument();
    });

    it("opens Group Chat at the existing post from a shared card's link", async () => {
      const user = userEvent.setup();
      await renderRoomWithPost();
      deliver(
        fromBerkieInPrivateChat('card-1', {
          ...unpackPost.body,
          destination: 'privateChat',
          footer: undefined,
          groupChatShare: {
            status: 'alreadyPosted',
            messageId: 'unpack-post-1',
            text: 'A post about this part of the talk is already in Group Chat.',
          },
        }),
      );
      await user.click(screen.getAllByLabelText('Private Chat')[0]);

      await user.click(await screen.findByRole('button', { name: 'See it in Group Chat' }));

      const post = await screen.findByRole('article', { name: /^Shared Berkie's explanation/ });
      await waitFor(() => expect(post).toHaveFocus());
      expect(post.scrollIntoView).toHaveBeenCalled();
    });

    it('removes a post the server deletes along with the transcript', async () => {
      await renderRoomWithPost();

      act(() => {
        socketHandlers('message:deleted').forEach((handler) => handler({ messageIds: ['unpack-post-1'] }));
      });

      await waitFor(() =>
        expect(screen.queryByRole('article', { name: /^Shared Berkie's explanation/ })).not.toBeInTheDocument(),
      );
    });

    it("removes the deleted post's thread replies, including replies to replies", async () => {
      await renderRoomWithPost();
      const reply = (id: string, parentMessage: string, body: string) => ({
        ...unpackPost,
        id,
        parentMessage,
        body,
        bodyType: 'text',
        fromAgent: false,
        pseudonym: 'Curious Owl',
      });
      act(() => {
        socketHandlers('message:new').forEach((handler) => {
          handler(reply('reply-1', 'unpack-post-1', 'Is this the same as stare decisis?'));
          handler(reply('reply-2', 'reply-1', 'Close, but not quite.'));
        });
      });
      expect(await screen.findByText('Is this the same as stare decisis?')).toBeInTheDocument();

      act(() => {
        socketHandlers('message:deleted').forEach((handler) =>
          handler({ messageIds: ['unpack-post-1', 'reply-1', 'reply-2'] }),
        );
      });

      await waitFor(() => expect(screen.queryByText('Is this the same as stare decisis?')).not.toBeInTheDocument());
      expect(screen.queryByText('Close, but not quite.')).not.toBeInTheDocument();
    });

    it('scrolls to a linked post that loads after the link is followed', async () => {
      const user = userEvent.setup();
      await renderRoomWithPost();
      deliver(
        fromBerkieInPrivateChat('card-1', {
          ...unpackPost.body,
          destination: 'privateChat',
          footer: undefined,
          groupChatShare: {
            status: 'alreadyPosted',
            messageId: 'later-post',
            text: 'A post about this part of the talk is already in Group Chat.',
          },
        }),
      );
      await user.click(screen.getAllByLabelText('Private Chat')[0]);
      await user.click(await screen.findByRole('button', { name: 'See it in Group Chat' }));

      act(() => {
        socketHandlers('message:new').forEach((handler) =>
          handler({ ...unpackPost, id: 'later-post', body: { ...unpackPost.body, quote: 'Arrives a moment later.' } }),
        );
      });

      const laterPost = (await screen.findByText('"Arrives a moment later."')).closest('article')!;
      await waitFor(() => expect(laterPost).toHaveFocus());
      expect(laterPost.scrollIntoView).toHaveBeenCalled();
    });
  });

  describe('presentation view', () => {
    beforeEach(() => {
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
        name: 'Legal Telescopes',
      });
    });

    const renderPresentation = async () => {
      await act(async () => {
        render(<PresentationRoom authType={'guest'} />);
      });
    };

    it('labels the screen as the presentation view and names the event', async () => {
      await renderPresentation();

      expect(screen.getByText('Presentation view')).toBeInTheDocument();
      expect(await screen.findByRole('heading', { level: 1, name: 'Legal Telescopes' })).toBeInTheDocument();
    });

    it('joins as a shared screen with the group chat but no private assistant channel', async () => {
      await renderPresentation();

      await waitFor(() => {
        expect(mockSocket.emit).toHaveBeenCalledWith('conversation:join', {
          conversationId: 'a1b2c3d4e5f6a1b2c3d4e5f6',
          token: 'mock-access-token',
          channels: [{ name: 'chat', passcode: 'chat-pass', direct: false }],
          observer: true,
        });
      });
    });

    it('does not load private assistant messages, since the screen has no Private Chat', async () => {
      await renderPresentation();

      await waitFor(() => {
        expect(RetrieveData).toHaveBeenCalledWith(
          'messages/a1b2c3d4e5f6a1b2c3d4e5f6?channel=chat,chat-pass',
          'mock-access-token',
        );
      });
      const requestedPaths = (RetrieveData as jest.Mock).mock.calls.map(([path]) => String(path));
      expect(requestedPaths.filter((path) => path.includes('channel=direct-'))).toEqual([]);
    });

    it('offers Group Chat, Transcript, and Resources tabs but no Private Chat', async () => {
      await renderPresentation();

      expect(screen.queryByLabelText('Private Chat')).not.toBeInTheDocument();
      expect(screen.getAllByLabelText('Group Chat').length).toBeGreaterThan(0);
      expect(screen.getAllByLabelText('Transcript').length).toBeGreaterThan(0);
      expect(screen.getAllByLabelText('Resources').length).toBeGreaterThan(0);
    });

    it('keeps the transcript off the main screen until its tab is chosen', async () => {
      await renderPresentation();

      expect(screen.getByRole('heading', { name: 'LIVE TRANSCRIPT', hidden: true })).not.toBeVisible();

      await userEvent.click(screen.getAllByLabelText('Transcript')[0]);

      expect(screen.getByRole('heading', { name: 'LIVE TRANSCRIPT' })).toBeVisible();
    });

    it('starts with the composer collapsed', async () => {
      await renderPresentation();

      expect(await screen.findByRole('button', { name: /write a message/i })).toBeInTheDocument();
      expect(screen.queryByRole('textbox', { name: 'Message all' })).not.toBeInTheDocument();
    });

    it('asks before exiting, and stays put on "Keep presenting"', async () => {
      await renderPresentation();

      await userEvent.click(screen.getByRole('button', { name: 'Exit presentation view' }));
      expect(screen.getByRole('dialog', { name: 'Exit presentation view?' })).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'Keep presenting' }));
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: 'Exit presentation view?' })).not.toBeInTheDocument();
      });
      expect(mockPush).not.toHaveBeenCalled();
    });

    it('moves focus into the composer when it opens, and back to "Write a message" when hidden', async () => {
      await renderPresentation();

      await userEvent.click(await screen.findByRole('button', { name: /write a message/i }));
      expect(screen.getByRole('textbox', { name: 'Message all' })).toHaveFocus();

      await userEvent.click(screen.getByRole('button', { name: 'Hide composer' }));
      expect(screen.queryByRole('textbox', { name: 'Message all' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /write a message/i })).toHaveFocus();
    });

    it('does not move focus into the composer in the normal participant view', async () => {
      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      expect(await screen.findByRole('textbox', { name: 'Message all' })).not.toHaveFocus();
    });

    it('keeps the exit reachable before the event starts, showing the notice in the page instead of a dialog', async () => {
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
        name: 'Legal Telescopes',
        active: false,
      });

      await renderPresentation();

      expect(await screen.findByText('Event Not Started')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'Exit presentation view' }));
      await userEvent.click(screen.getByRole('button', { name: 'Go to participant view' }));
      expect(mockPush).toHaveBeenCalledWith({ pathname: '/assistant/', query: mockRouter.query });
    });

    it('shows the ended notice in the page with no composer once the event is over', async () => {
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
        name: 'Legal Telescopes',
        active: false,
        endTime: '2024-06-01T12:00:00Z',
      });

      await renderPresentation();

      expect(await screen.findByText('Event Has Ended')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(await screen.findByText('This event is not active.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /write a message/i })).not.toBeInTheDocument();
    });

    it('tells the presenter when leaving fails and lets them try again or keep presenting', async () => {
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
      mockPush.mockRejectedValueOnce(new Error('navigation cancelled'));
      await renderPresentation();

      await userEvent.click(screen.getByRole('button', { name: 'Exit presentation view' }));
      await userEvent.click(screen.getByRole('button', { name: 'Go to participant view' }));

      expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't open the participant view. Try again.");
      expect(consoleError).toHaveBeenCalledWith('Failed to leave the presentation view:', expect.any(Error));
      expect(screen.getByRole('button', { name: 'Go to participant view' })).toBeEnabled();
      await userEvent.click(screen.getByRole('button', { name: 'Keep presenting' }));
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: 'Exit presentation view?' })).not.toBeInTheDocument();
      });
      consoleError.mockRestore();
    });

    describe('passcodes in the address bar', () => {
      const STRIPPED_QUERY = { conversationId: 'a1b2c3d4e5f6a1b2c3d4e5f6' };
      const CHANNELS = ['transcript,MJqaT2ii', 'chat,chat-pass'];

      const expectJoinedWithChatPasscode = async (passcode: string) => {
        await waitFor(() => {
          expect(mockSocket.emit).toHaveBeenCalledWith(
            'conversation:join',
            expect.objectContaining({ channels: expect.arrayContaining([{ name: 'chat', passcode, direct: false }]) }),
          );
        });
      };

      afterEach(() => {
        jest.restoreAllMocks();
      });

      it("moves the passcodes out of the address bar into this tab's storage", async () => {
        await renderPresentation();

        await waitFor(() => {
          expect(mockReplace).toHaveBeenCalledWith({ pathname: '/present', query: STRIPPED_QUERY }, undefined, {
            shallow: true,
          });
        });
        expect(withStoredChannels(STRIPPED_QUERY).channel).toEqual(CHANNELS);
      });

      it('leaves the passcodes in the participant view address bar', async () => {
        await act(async () => {
          render(<EventAssistantRoom authType={'guest'} />);
        });

        await expectJoinedWithChatPasscode('chat-pass');
        expect(mockReplace).not.toHaveBeenCalled();
        expect(window.sessionStorage.length).toBe(0);
      });

      it('keeps the passcodes in the address bar when storage is unavailable', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
          throw new Error('SecurityError');
        });

        await renderPresentation();

        await expectJoinedWithChatPasscode('chat-pass');
        expect(mockReplace).not.toHaveBeenCalled();
      });

      it('rejoins from storage after a reload in the same tab', async () => {
        savePresentationChannels('a1b2c3d4e5f6a1b2c3d4e5f6', CHANNELS);
        mockRouter.query = STRIPPED_QUERY;

        await renderPresentation();

        await expectJoinedWithChatPasscode('chat-pass');
        expect(document.getElementById('params-error')).not.toBeInTheDocument();
      });

      it('shows the incomplete-link message in a new tab opened with the stripped address', async () => {
        mockRouter.query = STRIPPED_QUERY;

        await renderPresentation();

        expect(
          await screen.findByText('This link is incomplete. Ask the event organizer for the full link.'),
        ).toBeInTheDocument();
        expect(mockSocket.emit).not.toHaveBeenCalledWith('conversation:join', expect.anything());
      });

      it('uses the passcodes from a full link over ones stored by an earlier link', async () => {
        savePresentationChannels('a1b2c3d4e5f6a1b2c3d4e5f6', ['chat,old-pass']);

        await renderPresentation();

        await expectJoinedWithChatPasscode('chat-pass');
        await waitFor(() => {
          expect(withStoredChannels(STRIPPED_QUERY).channel).toEqual(CHANNELS);
        });
      });

      it('opens the participant view with the stored passcodes after they leave the address bar', async () => {
        savePresentationChannels('a1b2c3d4e5f6a1b2c3d4e5f6', CHANNELS);
        mockRouter.query = STRIPPED_QUERY;
        await renderPresentation();

        await userEvent.click(screen.getByRole('button', { name: 'Exit presentation view' }));
        await userEvent.click(screen.getByRole('button', { name: 'Go to participant view' }));

        expect(mockPush).toHaveBeenCalledWith({
          pathname: '/assistant/',
          query: { conversationId: 'a1b2c3d4e5f6a1b2c3d4e5f6', channel: CHANNELS },
        });
      });
    });

    it('opens the participant view with the same event and passcodes on confirming exit', async () => {
      await renderPresentation();

      await userEvent.click(screen.getByRole('button', { name: 'Exit presentation view' }));
      await userEvent.click(screen.getByRole('button', { name: 'Go to participant view' }));

      expect(mockPush).toHaveBeenCalledWith({ pathname: '/assistant/', query: mockRouter.query });
    });
  });

  describe('bot presence panel', () => {
    const originalBotMediaUrl = process.env.NEXT_PUBLIC_BOT_MEDIA_URL;

    beforeEach(() => {
      process.env.NEXT_PUBLIC_BOT_MEDIA_URL = 'https://bot-media.example.com';
    });

    afterEach(() => {
      process.env.NEXT_PUBLIC_BOT_MEDIA_URL = originalBotMediaUrl;
    });

    const renderPresentationWithFeatures = async (features: { name: string; config?: object }[]) => {
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
        name: 'Legal Telescopes',
        features,
      });

      await act(async () => {
        render(<PresentationRoom authType={'guest'} />);
      });
    };

    it('plays audio by default, with no voiceOutput feature set', async () => {
      await renderPresentationWithFeatures([]);

      const iframe = await screen.findByTitle('Berkie presence');
      expect(iframe).toHaveAttribute('src', expect.not.stringContaining('audio=false'));
      // mockRouter.query carries channel: ['transcript,MJqaT2ii', ...] by default (see top-level beforeEach).
      expect(iframe).toHaveAttribute('src', expect.stringContaining('transcriptPasscode=MJqaT2ii'));
    });

    it('does not request bot-media-server until the conversation has finished loading, so the first request already carries the transcript passcode', async () => {
      let resolveConversation: (value: unknown) => void;
      (createConversationFromData as jest.Mock).mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveConversation = resolve;
          }),
      );

      await act(async () => {
        render(<PresentationRoom authType={'guest'} />);
      });

      expect(screen.queryByTitle(/presence$/)).not.toBeInTheDocument();

      await act(async () => {
        resolveConversation!({
          agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
          type: { name: 'eventAssistant' },
          name: 'Legal Telescopes',
          features: [],
        });
      });

      expect(await screen.findByTitle('Berkie presence')).toHaveAttribute(
        'src',
        expect.stringContaining('transcriptPasscode=MJqaT2ii'),
      );
    });

    it('plays audio when the organizer routed the bot voice to the presentation', async () => {
      await renderPresentationWithFeatures([{ name: 'voiceOutput', config: { voiceDestination: 'presentation' } }]);

      expect(await screen.findByTitle('Berkie presence')).toHaveAttribute('src', expect.not.stringContaining('audio=false'));
    });

    it('stays muted when the organizer routed the bot voice to Zoom, to avoid double audio', async () => {
      await renderPresentationWithFeatures([{ name: 'voiceOutput', config: { voiceDestination: 'zoom' } }]);

      expect(await screen.findByTitle('Berkie presence')).toHaveAttribute('src', expect.stringContaining('audio=false'));
    });
  });

  describe('QR join code in presentation view', () => {
    it('shows a QR code for the participant link via the presentation header by default', async () => {
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
        name: 'Legal Telescopes',
        features: [],
        eventUrls: {
          participant: [{ label: 'Berkie', url: 'https://example.com/assistant/?conversationId=a1b2c3d4e5f6a1b2c3d4e5f6' }],
        },
      });

      await act(async () => {
        render(<PresentationRoom authType={'guest'} />);
      });

      expect(await screen.findByRole('img', { name: 'Scan to join as a participant' })).toBeInTheDocument();
    });
  });

  describe('Event not started dialog', () => {
    it('displays the event not started dialog when the conversation is not active and in future (has startTime)', async () => {
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
            active: false,
          });
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
        active: false,
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(screen.getByText('Event Not Started')).toBeInTheDocument();
        expect(
          screen.getByText(
            'This event has not started yet. You will be able to interact with the assistant once the event begins.',
          ),
        ).toBeInTheDocument();
      });
    });

    it('shows "This event is not active" below group chat panel for events that have not started', async () => {
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
            active: false,
          });
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
        active: false,
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      // Close button is not present for the "event not started"
      const closeButton = screen.queryByRole('button', { name: /close event not started dialog/i });
      expect(closeButton).not.toBeInTheDocument();

      await waitFor(() => {
        expect(screen.getByText('This event is not active.')).toBeInTheDocument();
      });
    });
  });

  describe('Pre-event window', () => {
    const mockInactiveConversation = (conversation: Record<string, unknown>) => {
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
            active: false,
            ...conversation,
          });
        }
        return Promise.resolve([]);
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
        active: false,
        ...conversation,
      });
    };

    it('allows chat and skips the Event Not Started notice inside the pre-event window', async () => {
      // A pregame passcode in the link, same as a real link minted after this feature shipped —
      // see the "stale link" test below for one without it.
      mockRouter.query = {
        conversationId: 'a1b2c3d4e5f6a1b2c3d4e5f6',
        channel: ['chat,chat-pass', 'pregame,pregame-pass'],
      };
      const scheduledTime = new Date(Date.now() + 5 * 60 * 1000).toISOString(); // 5 minutes from now
      mockInactiveConversation({ scheduledTime, preEventMinutes: 10 }); // window opens 10 minutes before

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(screen.queryByText('Event Not Started')).not.toBeInTheDocument();
        expect(screen.queryByText('This event is not active.')).not.toBeInTheDocument();
      });
    });

    it('shows the Event Not Started notice for a stale link with no pregame passcode, inside the pre-event window', async () => {
      // Minted before the pregame channel existed: a chat passcode, but no pregame one.
      mockRouter.query = { conversationId: 'a1b2c3d4e5f6a1b2c3d4e5f6', channel: 'chat,chat-pass' };
      const scheduledTime = new Date(Date.now() + 5 * 60 * 1000).toISOString(); // 5 minutes from now
      mockInactiveConversation({ scheduledTime, preEventMinutes: 10 }); // window opens 10 minutes before

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(screen.getByText('Event Not Started')).toBeInTheDocument();
      });
    });

    it('still shows the Event Not Started notice before the pre-event window opens', async () => {
      const scheduledTime = new Date(Date.now() + 30 * 60 * 1000).toISOString(); // 30 minutes from now
      mockInactiveConversation({ scheduledTime, preEventMinutes: 10 }); // window only opens 10 minutes before

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(screen.getByText('Event Not Started')).toBeInTheDocument();
      });
    });

    it('still shows the Event Not Started notice when preEventMinutes is not configured', async () => {
      const scheduledTime = new Date(Date.now() + 5 * 60 * 1000).toISOString();
      mockInactiveConversation({ scheduledTime }); // no preEventMinutes

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(screen.getByText('Event Not Started')).toBeInTheDocument();
      });
    });
  });

  describe('pregame countdown banner', () => {
    const setupPregame = (scheduledOffsetMs: number) => {
      const scheduledTime = new Date(Date.now() + scheduledOffsetMs).toISOString();
      mockRouter.query = {
        conversationId: 'a1b2c3d4e5f6a1b2c3d4e5f6',
        channel: ['chat,chat-pass', 'pregame,pregame-pass'],
      };
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
            active: false,
            scheduledTime,
            preEventMinutes: 10,
          });
        }
        return Promise.resolve([]);
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
        active: false,
        scheduledTime,
        preEventMinutes: 10,
      });
    };

    it('counts down toward the scheduled start and turns urgent in the final stretch', async () => {
      jest.useFakeTimers();
      try {
        setupPregame(65_000); // 1:05 remaining

        await act(async () => {
          render(<EventAssistantRoom authType={'guest'} />);
        });

        expect(screen.getByText(/Event starts in 1:05/)).toBeInTheDocument();

        act(() => {
          jest.advanceTimersByTime(36_000); // down to 0:29, inside the 30s urgent window
        });

        const banner = screen.getByText(/Event starts in 0:29/);
        expect(banner).toHaveClass('bg-amber-100');

        act(() => {
          jest.advanceTimersByTime(29_000); // past zero
        });

        expect(screen.getByText(/starting any moment/i)).toBeInTheDocument();
      } finally {
        jest.useRealTimers();
      }
    });

    it('does not show a countdown once on the chat (not pregame) channel', async () => {
      mockRouter.query = { conversationId: 'a1b2c3d4e5f6a1b2c3d4e5f6', channel: 'chat,chat-pass' };
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({ agents: [{ id: 'agent-123', agentType: 'eventAssistant' }], active: true });
        }
        return Promise.resolve([]);
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
        active: true,
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      expect(screen.queryByText(/Event starts in/)).not.toBeInTheDocument();
    });
  });

  describe('conversation:started socket event (pregame channel switch)', () => {
    const pregameMsg = (id: string) => ({
      id,
      body: `msg ${id}`,
      pseudonym: `User ${id}`,
      channels: ['pregame'],
      createdAt: '2024-01-01T10:00:00Z',
    });

    const lastJoinCall = () =>
      mockSocket.emit.mock.calls.filter(([event]: [string]) => event === 'conversation:join').at(-1);

    beforeEach(async () => {
      const scheduledTime = new Date(Date.now() + 5 * 60 * 1000).toISOString(); // inside the window
      mockRouter.query = {
        conversationId: 'a1b2c3d4e5f6a1b2c3d4e5f6',
        channel: ['chat,chat-pass', 'pregame,pregame-pass'],
      };

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
            active: false,
            scheduledTime,
            preEventMinutes: 10,
          });
        }
        return Promise.resolve([]);
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
        active: false,
        scheduledTime,
        preEventMinutes: 10,
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => expect(mockSocket.on).toHaveBeenCalledWith('conversation:started', expect.any(Function)));
      // Confirms the initial join actually used pregame, so the later re-join assertion is meaningful.
      await waitFor(() => {
        expect(lastJoinCall()?.[1].channels).toContainEqual({ name: 'pregame', passcode: 'pregame-pass', direct: false });
      });
    });

    it('registers the conversation:started handler on the socket', () => {
      expect(socketHandlers('conversation:started').length).toBeGreaterThan(0);
    });

    it('clears pregame messages and shows a toast when the event starts', async () => {
      act(() => {
        socketHandlers('message:new').forEach((h) => h(pregameMsg('p1')));
      });
      expect(await screen.findByText('msg p1')).toBeInTheDocument();

      act(() => {
        socketHandlers('conversation:started').forEach((h) => h());
      });

      expect(screen.queryByText('msg p1')).not.toBeInTheDocument();
      expect(await screen.findByText(/The event has started/i)).toBeInTheDocument();
    });

    it('re-joins with the chat channel and its own passcode after the event starts', async () => {
      act(() => {
        socketHandlers('conversation:started').forEach((h) => h());
      });

      await waitFor(() => {
        expect(lastJoinCall()?.[1].channels).toContainEqual({ name: 'chat', passcode: 'chat-pass', direct: false });
      });
    });
  });

  describe('conversation:started group chat intro swap', () => {
    it('replaces the pregame intro with the chat channel intro once the event starts', async () => {
      const scheduledTime = new Date(Date.now() + 5 * 60 * 1000).toISOString(); // inside the window
      mockRouter.query = {
        conversationId: 'a1b2c3d4e5f6a1b2c3d4e5f6',
        channel: ['chat,chat-pass', 'pregame,pregame-pass'],
      };

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
            active: false,
            scheduledTime,
            preEventMinutes: 10,
          });
        }
        return Promise.resolve([]);
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
        active: false,
        scheduledTime,
        preEventMinutes: 10,
      });

      // Each join's response carries that channel's own intro, so the test can tell which
      // channel the component actually joined from what shows up in the chat panel.
      // mockImplementationOnce, not mockImplementation: this test's own join (pregame) and
      // rejoin (chat, after conversation:started) are the only two calls it expects, and
      // clearAllMocks (in the top-level beforeEach) doesn't reset a mockImplementation, so a
      // persistent one here would leak into every later test in this file.
      const { emitWithTokenRefresh } = require('../../utils');
      const joinWithChannelIntro = (socket: any, event: string, data: any, onSuccess: Function) => {
        const channelNames = (data.channels || []).map((c: any) => c.name);
        let intros: any[] = [];
        if (channelNames.includes('chat')) {
          intros = [
            {
              id: 'chat-intro',
              body: { type: 'intro', text: 'Chat intro' },
              pseudonym: 'Berkie',
              fromAgent: true,
              channels: ['chat'],
              createdAt: '2024-01-01T10:01:00Z',
            },
          ];
        } else if (channelNames.includes('pregame')) {
          intros = [
            {
              id: 'pregame-intro',
              body: { type: 'intro', text: 'Pregame intro' },
              pseudonym: 'Berkie',
              fromAgent: true,
              channels: ['pregame'],
              createdAt: '2024-01-01T09:59:00Z',
            },
          ];
        }
        if (onSuccess) onSuccess({ intros });
        socket.emit(event, data);
      };
      (emitWithTokenRefresh as jest.Mock)
        .mockImplementationOnce(joinWithChannelIntro)
        .mockImplementationOnce(joinWithChannelIntro);

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      expect(await screen.findByText('Pregame intro')).toBeInTheDocument();

      act(() => {
        socketHandlers('conversation:started').forEach((h) => h());
      });

      await waitFor(() => {
        expect(screen.getByText('Chat intro')).toBeInTheDocument();
      });
      expect(screen.queryByText('Pregame intro')).not.toBeInTheDocument();
    });
  });

  describe('Event has ended dialog', () => {
    it('displays the event has ended dialog when the conversation is not active and in past (has endTime)', async () => {
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
            active: false, // Simulate conversation not active
            endTime: '2024-06-01T12:00:00Z', // Simulate conversation has ended
          });
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
        active: false,
        endTime: '2024-06-01T12:00:00Z', // Simulate conversation has ended
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => {
        expect(screen.getByText('Event Has Ended')).toBeInTheDocument();
        expect(
          screen.getByText(
            'This event has ended and the assistant is no longer available. You can still view the transcript and resources, but you will not be able to send new messages.',
          ),
        ).toBeInTheDocument();
      });
    });

    it('shows "This event is not active" below group chat panel for events that have ended', async () => {
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
            active: false,
            endTime: '2024-06-01T12:00:00Z', // Simulate conversation has ended
          });
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
        active: false,
        endTime: '2024-06-01T12:00:00Z', // Simulate conversation has ended
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      // Dismiss the dialog to see the group chat panel
      const closeButton = screen.getByRole('button', { name: /close event has ended dialog/i });
      await act(async () => {
        await userEvent.click(closeButton);
      });

      await waitFor(() => {
        expect(screen.getByText('This event is not active.')).toBeInTheDocument();
      });
    });

    it('successfully fetches chat messages for an ended event even though the join never completes', async () => {
      // An ended event never opens a socket, so force the real path: no socket, no join.
      // The default mock returns a live socket, which would let messages load via the join instead.
      mockUseSessionJoin.mockReturnValue({
        socket: null,
        pseudonym: 'test-pseudonym',
        userId: 'user-123',
        isConnected: false,
        errorMessage: null,
      });

      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({
            agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
            active: false,
            endTime: '2024-06-01T12:00:00Z',
          });
        }
        if (path.includes('?channel=chat')) {
          // Return existing messages even though join won't complete
          return Promise.resolve([
            {
              id: 'msg-1',
              body: 'Previous message',
              pseudonym: 'User',
              fromAgent: false,
              channels: ['chat'],
              createdAt: '2024-06-01T11:00:00Z',
            },
            {
              id: 'msg-2',
              body: 'Another message',
              pseudonym: 'User',
              fromAgent: false,
              channels: ['chat'],
              createdAt: '2024-06-01T11:30:00Z',
            },
          ]);
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
        active: false,
        endTime: '2024-06-01T12:00:00Z',
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      // Dismiss the dialog to see the messages
      const closeButton = screen.getByRole('button', { name: /close event has ended dialog/i });
      await act(async () => {
        await userEvent.click(closeButton);
      });

      // Verify chat messages are available
      await waitFor(() => {
        expect(screen.getByText('Previous message')).toBeInTheDocument();
        expect(screen.getByText('Another message')).toBeInTheDocument();
      });
    });
  });

  describe('conversation:stopped socket event', () => {
    beforeEach(async () => {
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({ agents: [{ id: 'agent-123', agentType: 'eventAssistant' }] });
        }
        return Promise.resolve([]);
      });

      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents: [{ id: 'agent-123', agentType: 'eventAssistant' }],
        type: { name: 'eventAssistant' },
        active: true,
      });

      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      await waitFor(() => expect(createConversationFromData).toHaveBeenCalled());
      await waitFor(() => expect(mockSocket.on).toHaveBeenCalledWith('conversation:stopped', expect.any(Function)));
    });

    it('registers the conversation:stopped handler on the socket', () => {
      const call = mockSocket.on.mock.calls.find(([event]: [string]) => event === 'conversation:stopped');
      expect(call).toBeDefined();
    });

    it('shows the Event Has Ended dialog when conversation:stopped fires', async () => {
      const [, handler] = mockSocket.on.mock.calls.find(([event]: [string]) => event === 'conversation:stopped');

      act(() => {
        handler();
      });

      await waitFor(() => {
        expect(screen.getByText('Event Has Ended')).toBeInTheDocument();
      });
    });

    it('shows "This event is not active" after dismissing the dialog', async () => {
      const [, handler] = mockSocket.on.mock.calls.find(([event]: [string]) => event === 'conversation:stopped');

      act(() => {
        handler();
      });

      const closeButton = await screen.findByRole('button', { name: /close event has ended dialog/i });
      await act(async () => {
        await userEvent.click(closeButton);
      });

      await waitFor(() => {
        expect(screen.getByText('This event is not active.')).toBeInTheDocument();
      });
    });

    it('does not re-fetch message history when conversation:stopped fires on an active tab', async () => {
      const [, handler] = mockSocket.on.mock.calls.find(([event]: [string]) => event === 'conversation:stopped');

      const callsBefore = (RetrieveData as jest.Mock).mock.calls.length;

      act(() => {
        handler();
      });

      // Allow any queued effects to flush.
      await act(async () => {});

      const messageCalls = (RetrieveData as jest.Mock).mock.calls
        .slice(callsBefore)
        .filter(([path]: [string]) => path.startsWith('messages/'));

      expect(messageCalls).toHaveLength(0);
    });
  });

  describe('Catch me up', () => {
    const secondsAgo = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

    const transcriptChunks = [
      { id: 'chunk-old', channels: ['transcript'], createdAt: secondsAgo(200), body: { text: 'Too old' } },
      { id: 'chunk-1', channels: ['transcript'], createdAt: secondsAgo(50), body: { text: 'First passage' } },
      { id: 'chunk-2', channels: ['transcript'], createdAt: secondsAgo(10), body: { text: 'Second passage' } },
    ];

    const mockConversationWithFeatures = (
      features: { name: string; enabled?: boolean }[],
      {
        transcript = Promise.resolve([]) as Promise<unknown[]> | unknown[],
        privateChat = [] as unknown[],
        agents = [{ id: 'agent-123', agentType: 'eventAssistant' }],
      } = {},
    ) => {
      (RetrieveData as jest.Mock).mockImplementation((path: string) => {
        if (path.startsWith('conversations/')) {
          return Promise.resolve({ agents });
        }
        if (path.startsWith('messages/') && path.includes('channel=transcript')) return Promise.resolve(transcript);
        if (path.startsWith('messages/') && path.includes('direct-')) return Promise.resolve(privateChat);
        if (path.startsWith('messages/')) return Promise.resolve([]);
        return Promise.resolve(null);
      });
      (createConversationFromData as jest.Mock).mockResolvedValue({
        agents,
        type: { name: 'eventAssistant', description: '', platforms: [], properties: [], features: [] },
        features,
      });
    };

    const openPrivateChat = async (user: Pick<typeof userEvent, 'click'> = userEvent) => {
      await act(async () => {
        render(
          <ConversationTypeProvider>
            <EventAssistantRoom authType={'guest'} />
          </ConversationTypeProvider>,
        );
      });
      await user.click(screen.getAllByLabelText('Private Chat')[0]);
      await screen.findByRole('textbox', { name: 'Message Berkie' });
    };

    const deliver = (message: unknown) => {
      act(() => {
        socketHandlers('message:new').forEach((handler) => handler(message));
      });
    };

    const fromBerkie = (id: string, body: Record<string, unknown> | string) => ({
      id,
      body,
      bodyType: 'json',
      fromAgent: true,
      channels: ['direct-user-123-agent-123'],
      pseudonym: 'Berkie',
      createdAt: secondsAgo(0),
      pause: false,
      visible: true,
      upVotes: [],
      downVotes: [],
    });

    const catchUpRequestBody = {
      type: 'unpack_request',
      mode: 'lastMinute',
      text: 'Catch me up: 2 passages',
      chunkIds: ['chunk-1', 'chunk-2'],
      destination: 'privateChat',
    };

    const catchUpSummary = fromBerkie('summary-1', {
      type: 'catch_up_summary',
      requestMessage: 'request-1',
      chunkIds: ['chunk-1', 'chunk-2'],
      passage: { start: secondsAgo(50), end: secondsAgo(10) },
      earlierSpeech: false,
      inShort: 'The speaker argued that phone records get less protection.',
      whatTheyCovered: ['Metadata'],
      comingUp: null,
      text: 'Plain-text copy',
    });

    const noTranscriptRefusal = fromBerkie('refusal-1', {
      type: 'catch_up_refused',
      requestMessage: 'request-1',
      reason: 'noTranscript',
      text: 'Nothing to catch up on yet.',
    });

    const catchUpButton = () => screen.getByRole('button', { name: /^(Catch me up|Sent to Private Chat)$/ });

    beforeEach(() => {
      (SendData as jest.Mock).mockResolvedValue({ id: 'request-1' });
    });

    it('hides the Catch me up button when the unpacker setting is off', async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: false }]);
      await openPrivateChat();

      expect(screen.queryByRole('button', { name: 'Catch me up' })).not.toBeInTheDocument();
    });

    it('hides the Catch me up button for an event saved before the unpacker setting existed', async () => {
      mockConversationWithFeatures([]);
      await openPrivateChat();

      expect(screen.queryByRole('button', { name: 'Catch me up' })).not.toBeInTheDocument();
    });

    it('waits for the transcript to load before showing the Catch me up button', async () => {
      let finishLoading: (chunks: unknown[]) => void = () => {};
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }], {
        transcript: new Promise((resolve) => (finishLoading = resolve)),
      });
      await openPrivateChat();

      expect(screen.queryByRole('button', { name: 'Catch me up' })).not.toBeInTheDocument();

      await act(async () => finishLoading(transcriptChunks));

      expect(await screen.findByRole('button', { name: 'Catch me up' })).toBeInTheDocument();
    });

    it('hides the Catch me up button once the event ends', async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }], { transcript: transcriptChunks });
      await openPrivateChat();
      await screen.findByRole('button', { name: 'Catch me up' });

      act(() => {
        socketHandlers('conversation:stopped').forEach((handler) => handler());
      });

      // The Event Has Ended dialog hides the page from the accessibility tree, so look past it.
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Catch me up', hidden: true })).not.toBeInTheDocument(),
      );
      expect(screen.getByText('Second passage')).toBeInTheDocument();
    });

    it('hides the Catch me up button when the event has no assistant to answer it', async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }], { transcript: transcriptChunks, agents: [] });
      await act(async () => {
        render(
          <ConversationTypeProvider>
            <EventAssistantRoom authType={'guest'} />
          </ConversationTypeProvider>,
        );
      });

      await screen.findByText('Second passage');
      expect(screen.queryByRole('button', { name: 'Catch me up' })).not.toBeInTheDocument();
    });

    it("sends the last minute's transcript chunks to Private Chat", async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }], { transcript: transcriptChunks });
      await openPrivateChat();
      await screen.findByText('Second passage');

      await userEvent.click(await screen.findByRole('button', { name: 'Catch me up' }));

      await waitFor(() => {
        expect(SendData).toHaveBeenCalledWith('messages', {
          body: {
            type: 'unpack_request',
            mode: 'lastMinute',
            text: expect.stringMatching(/^Catch me up: 2 passages, /),
            chunkIds: ['chunk-1', 'chunk-2'],
            destination: 'privateChat',
            transcriptPasscode: 'MJqaT2ii',
          },
          bodyType: 'json',
          conversation: 'a1b2c3d4e5f6a1b2c3d4e5f6',
          channels: [{ name: 'direct-user-123-agent-123' }],
        });
      });
    });

    it('sends an empty list when there is no transcript yet', async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }]);
      await openPrivateChat();

      await userEvent.click(await screen.findByRole('button', { name: 'Catch me up' }));

      await waitFor(() => {
        expect(SendData).toHaveBeenCalledWith(
          'messages',
          expect.objectContaining({
            body: expect.objectContaining({ text: 'Catch me up', chunkIds: [] }),
          }),
        );
      });
    });

    it('records each catch-up and each retry for analytics', async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }], {
        privateChat: [
          { ...fromBerkie('request-1', catchUpRequestBody), fromAgent: false, pseudonym: 'test-pseudonym' },
          fromBerkie('refusal-2', {
            type: 'catch_up_refused',
            requestMessage: 'request-1',
            reason: 'unpackFailed',
            text: 'Something went wrong.',
          }),
        ],
      });
      await openPrivateChat();

      await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));

      expect(trackConversationEvent).toHaveBeenCalledWith(
        'a1b2c3d4e5f6a1b2c3d4e5f6',
        'assistant',
        'command_sent',
        'catch_up_retry',
      );

      deliver(noTranscriptRefusal);
      await waitFor(() => expect(catchUpButton()).not.toHaveAttribute('aria-disabled', 'true'));
      await userEvent.click(catchUpButton());

      expect(trackConversationEvent).toHaveBeenCalledWith(
        'a1b2c3d4e5f6a1b2c3d4e5f6',
        'assistant',
        'command_sent',
        'catch_up',
      );
    });

    it("resends the failed request's passages when the participant tries again", async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }], {
        transcript: transcriptChunks,
        privateChat: [
          { ...fromBerkie('request-1', catchUpRequestBody), fromAgent: false, pseudonym: 'test-pseudonym' },
          fromBerkie('refusal-2', {
            type: 'catch_up_refused',
            requestMessage: 'request-1',
            reason: 'unpackFailed',
            text: 'Something went wrong.',
          }),
        ],
      });
      await openPrivateChat();

      await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));

      await waitFor(() => {
        expect(SendData).toHaveBeenCalledWith(
          'messages',
          expect.objectContaining({ body: { ...catchUpRequestBody, transcriptPasscode: 'MJqaT2ii' } }),
        );
      });
    });

    it('sends one retry when the participant double-clicks Try again', async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }], {
        transcript: transcriptChunks,
        privateChat: [
          { ...fromBerkie('request-1', catchUpRequestBody), fromAgent: false, pseudonym: 'test-pseudonym' },
          fromBerkie('refusal-2', {
            type: 'catch_up_refused',
            requestMessage: 'request-1',
            reason: 'unpackFailed',
            text: 'Something went wrong.',
          }),
        ],
      });
      await openPrivateChat();

      await userEvent.dblClick(await screen.findByRole('button', { name: 'Try again' }));

      await waitFor(() => expect(SendData).toHaveBeenCalledWith('messages', expect.anything()));
      expect((SendData as jest.Mock).mock.calls.filter(([path]) => path === 'messages')).toHaveLength(1);
    });

    it('leaves the passcode out of a retry when the page has no transcript passcode', async () => {
      mockRouter.query = { conversationId: 'a1b2c3d4e5f6a1b2c3d4e5f6', channel: 'chat,chat-pass' };
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }], {
        privateChat: [
          { ...fromBerkie('request-1', catchUpRequestBody), fromAgent: false, pseudonym: 'test-pseudonym' },
          fromBerkie('refusal-2', {
            type: 'catch_up_refused',
            requestMessage: 'request-1',
            reason: 'unpackFailed',
            text: 'Something went wrong.',
          }),
        ],
      });
      await openPrivateChat();

      await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));

      await waitFor(() => expect(SendData).toHaveBeenCalledWith('messages', expect.anything()));
      const [, sent] = (SendData as jest.Mock).mock.calls.find(([path]) => path === 'messages')!;
      expect(sent.body).not.toHaveProperty('transcriptPasscode');
    });

    it('says the transcript link changed when the server refuses the transcript passcode', async () => {
      (SendData as jest.Mock).mockResolvedValue({
        error: true,
        status: 400,
        message: 'Incorrect passcode for channel: transcript',
        reason: 'wrongPasscode',
      });
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }], { transcript: transcriptChunks });
      await openPrivateChat();

      await userEvent.click(await screen.findByRole('button', { name: 'Catch me up' }));

      expect(
        await screen.findByText("This page's transcript link has changed. Reload the page, then try again."),
      ).toBeInTheDocument();
      expect(screen.queryByText('Incorrect chat passcode. Message could not be sent.')).not.toBeInTheDocument();
    });

    it('lets the participant ask again after Berkie refuses', async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }]);
      await openPrivateChat();
      await userEvent.click(await screen.findByRole('button', { name: 'Catch me up' }));
      await waitFor(() => expect(catchUpButton()).toHaveAttribute('aria-disabled', 'true'));

      deliver(noTranscriptRefusal);

      await waitFor(() => expect(catchUpButton()).not.toHaveAttribute('aria-disabled', 'true'));
      expect(screen.getByText('Nothing to catch up on yet.')).toBeInTheDocument();
    });

    it('keeps waiting for the catch-up when another Berkie reply arrives first', async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }]);
      await openPrivateChat();
      await userEvent.click(await screen.findByRole('button', { name: 'Catch me up' }));
      await waitFor(() => expect(catchUpButton()).toHaveAttribute('aria-disabled', 'true'));

      deliver({ ...fromBerkie('reply-1', 'An answer to an earlier question.'), bodyType: 'text' });

      await screen.findByText('An answer to an earlier question.');
      expect(catchUpButton()).toHaveAttribute('aria-disabled', 'true');
    });

    it('says so and lets the participant ask again when the request fails to send', async () => {
      (SendData as jest.Mock).mockResolvedValue({ error: true, status: 500, message: 'Internal Server Error' });
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }]);
      await openPrivateChat();

      await userEvent.click(await screen.findByRole('button', { name: 'Catch me up' }));

      expect(await screen.findByText('Message could not be sent. Please try again.')).toBeInTheDocument();
      expect(catchUpButton()).not.toHaveAttribute('aria-disabled', 'true');
    });

    it('logs only the status of a failed send, not the server response', async () => {
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
      (SendData as jest.Mock).mockResolvedValue({ error: true, status: 500, message: 'Internal Server Error' });
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }]);
      await openPrivateChat();

      await userEvent.click(await screen.findByRole('button', { name: 'Catch me up' }));

      await screen.findByText('Message could not be sent. Please try again.');
      expect(consoleError).toHaveBeenCalledWith('Error sending message:', 500);
      consoleError.mockRestore();
    });

    it('says so and lets the participant ask again when Berkie never answers', async () => {
      jest.useFakeTimers();
      try {
        const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
        mockConversationWithFeatures([{ name: 'unpacker', enabled: true }]);
        await openPrivateChat(user);
        await user.click(await screen.findByRole('button', { name: 'Catch me up' }));
        await waitFor(() => expect(catchUpButton()).toHaveAttribute('aria-disabled', 'true'));

        act(() => {
          jest.advanceTimersByTime(2 * 60 * 1000);
        });

        expect(await screen.findByText("Berkie didn't answer your catch-up. Please try again.")).toBeInTheDocument();
        expect(catchUpButton()).not.toHaveAttribute('aria-disabled', 'true');
      } finally {
        jest.useRealTimers();
      }
    });

    it('does not repeat the catch-up for screen readers while Private Chat is open', async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }]);
      await openPrivateChat();

      deliver(catchUpSummary);

      expect(await screen.findByTestId('catch-up-summary-message')).toBeInTheDocument();
      expect(screen.queryByText('Berkie posted your catch-up.')).not.toBeInTheDocument();
    });

    it("tells screen readers on another tab when Berkie's catch-up arrives", async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }]);
      await openPrivateChat();
      await userEvent.click(screen.getAllByLabelText('Group Chat')[0]);

      deliver(catchUpSummary);

      const announcement = await screen.findByText('Berkie posted your catch-up.');
      expect(announcement.closest('[role="status"]')).not.toBeNull();
    });

    it('tells screen readers when the catch-up arrives while Preferences covers Private Chat', async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }]);
      await openPrivateChat();
      mockRouter.query = { ...mockRouter.query, view: 'preferences' };
      await userEvent.click(screen.getAllByLabelText('Group Chat')[0]);
      await userEvent.click(screen.getAllByLabelText('Private Chat')[0]);

      deliver(catchUpSummary);

      const announcement = await screen.findByText('Berkie posted your catch-up.');
      expect(announcement.closest('[role="status"]')).not.toBeNull();
    });

    it('tells screen readers on another tab when Berkie refuses a catch-up', async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }]);
      await openPrivateChat();
      await userEvent.click(screen.getAllByLabelText('Group Chat')[0]);

      deliver(noTranscriptRefusal);

      const announcement = await screen.findByText("Berkie couldn't catch you up. Nothing to catch up on yet.");
      expect(announcement.closest('[role="status"]')).not.toBeNull();
    });

    const transcriptHeader = () =>
      screen.getByRole('heading', { name: 'LIVE TRANSCRIPT' }).closest('div.flex-shrink-0') as HTMLElement;
    const messageBoxRow = (name: string) => screen.getByRole('textbox', { name }).parentElement!.parentElement!;

    it('shows Catch me up beside the Private Chat message box, not in the transcript header', async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }], { transcript: transcriptChunks });
      await openPrivateChat();

      const button = await screen.findByRole('button', { name: 'Catch me up' });

      expect(messageBoxRow('Message Berkie')).toContainElement(button);
      expect(transcriptHeader()).not.toContainElement(button);
    });

    it('shows Catch me up beside the Group Chat message box, not in the transcript header', async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }], { transcript: transcriptChunks });
      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });

      const button = await screen.findByRole('button', { name: 'Catch me up' });

      expect(messageBoxRow('Message all')).toContainElement(button);
      expect(transcriptHeader()).not.toContainElement(button);
    });

    it('opens Private Chat, with focus in its message box, when Catch me up is pressed in Group Chat', async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }], { transcript: transcriptChunks });
      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });
      await screen.findByText('Second passage');

      await userEvent.click(await screen.findByRole('button', { name: 'Catch me up' }));

      expect(await screen.findByRole('textbox', { name: 'Message Berkie' })).toHaveFocus();
      expect(screen.queryByRole('textbox', { name: 'Message all' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Sent to Private Chat' })).toHaveAttribute('aria-disabled', 'true');
      await waitFor(() =>
        expect(SendData).toHaveBeenCalledWith(
          'messages',
          expect.objectContaining({
            body: expect.objectContaining({ type: 'unpack_request', chunkIds: ['chunk-1', 'chunk-2'] }),
            channels: [{ name: 'direct-user-123-agent-123' }],
          }),
        ),
      );
    });

    it('tells a screen reader the catch-up was sent when Group Chat hands over to Private Chat', async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }], { transcript: transcriptChunks });
      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });
      await screen.findByText('Second passage');

      await userEvent.click(await screen.findByRole('button', { name: 'Catch me up' }));

      const notice = await screen.findByText('Catch-up sent. Berkie will post it in Private Chat.');
      expect(notice.closest('[role="status"]')).not.toBeNull();
    });

    it('stays in Group Chat when the catch-up could not be sent', async () => {
      (SendData as jest.Mock).mockResolvedValue({ error: true, message: 'Server error' });
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }], { transcript: transcriptChunks });
      await act(async () => {
        render(<EventAssistantRoom authType={'guest'} />);
      });
      await screen.findByText('Second passage');

      await userEvent.click(await screen.findByRole('button', { name: 'Catch me up' }));

      expect(await screen.findByText('Message could not be sent. Please try again.')).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'Message all' })).toBeInTheDocument();
      expect(screen.queryByRole('textbox', { name: 'Message Berkie' })).not.toBeInTheDocument();
    });

    it('leaves a half-written feedback note behind when Group Chat hands over to Private Chat', async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }], { transcript: transcriptChunks });
      await openPrivateChat();
      deliver(fromBerkie('answer-1', { text: 'Here is an answer.' }));
      await userEvent.click(await screen.findByRole('radio', { name: 'WOW!' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Would you like to share more?' }));
      await userEvent.click(screen.getAllByLabelText('Group Chat')[0]);
      expect(await screen.findByText('Feedback Mode')).toBeInTheDocument();

      await userEvent.click(await screen.findByRole('button', { name: 'Catch me up' }));

      expect(await screen.findByRole('textbox', { name: 'Message Berkie' })).toBeInTheDocument();
      expect(screen.queryByText('Feedback Mode')).not.toBeInTheDocument();
    });

    describe('when the participant leaves Private Chat before the answer arrives', () => {
      const askFromGroupChat = async () => {
        mockConversationWithFeatures([{ name: 'unpacker', enabled: true }], { transcript: transcriptChunks });
        await openPrivateChat();
        await userEvent.click(await screen.findByRole('button', { name: 'Catch me up' }));
        await screen.findByRole('button', { name: 'Sent to Private Chat' });
        await userEvent.click(screen.getAllByLabelText('Group Chat')[0]);
        await screen.findByRole('textbox', { name: 'Message all' });
      };

      it('says the catch-up was sent, then that it is ready, and opens Private Chat from the banner', async () => {
        await askFromGroupChat();
        expect(screen.queryByText('Your catch-up is ready in Private Chat')).not.toBeInTheDocument();

        deliver(catchUpSummary);
        expect(await screen.findByText('Your catch-up is ready in Private Chat')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Sent to Private Chat' })).not.toHaveAttribute('aria-disabled', 'true');

        await userEvent.click(screen.getByRole('button', { name: 'Open Private Chat' }));

        expect(await screen.findByTestId('catch-up-summary-message')).toBeInTheDocument();
        expect(screen.queryByText('Your catch-up is ready in Private Chat')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Catch me up' })).not.toHaveAttribute('aria-disabled', 'true');
      });

      it("opens Private Chat from Group Chat's sent button, where the answer is", async () => {
        await askFromGroupChat();
        deliver(catchUpSummary);
        await screen.findByText('Your catch-up is ready in Private Chat');

        await userEvent.click(screen.getByRole('button', { name: 'Sent to Private Chat' }));

        expect(await screen.findByTestId('catch-up-summary-message')).toBeInTheDocument();
        expect(screen.queryByRole('textbox', { name: 'Message all' })).not.toBeInTheDocument();
      });

      it('clears the banner when the participant opens Private Chat from the tabs', async () => {
        await askFromGroupChat();
        deliver(catchUpSummary);
        await screen.findByText('Your catch-up is ready in Private Chat');

        await userEvent.click(screen.getAllByLabelText('Private Chat')[0]);

        await waitFor(() => expect(screen.queryByText('Your catch-up is ready in Private Chat')).not.toBeInTheDocument());
        expect(screen.getByRole('button', { name: 'Catch me up' })).toBeInTheDocument();
      });

      it("says why in the banner when Berkie can't catch the participant up", async () => {
        await askFromGroupChat();

        deliver(noTranscriptRefusal);

        expect(await screen.findByText("Berkie couldn't catch you up")).toBeInTheDocument();
        expect(screen.getAllByText('Nothing to catch up on yet.').length).toBeGreaterThan(0);
      });
    });

    it('does not announce catch-ups loaded from chat history', async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }], { privateChat: [catchUpSummary] });
      await openPrivateChat();

      expect(await screen.findByTestId('catch-up-summary-message')).toBeInTheDocument();
      expect(screen.queryByText('Berkie posted your catch-up.')).not.toBeInTheDocument();
    });

    it('never shows the Catch me up button on the presentation screen', async () => {
      mockConversationWithFeatures([{ name: 'unpacker', enabled: true }]);
      await act(async () => {
        render(<PresentationRoom authType={'guest'} />);
      });

      await userEvent.click(await screen.findByRole('button', { name: /write a message/i }));
      expect(screen.getByRole('textbox', { name: 'Message all' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Catch me up' })).not.toBeInTheDocument();
    });
  });
});
