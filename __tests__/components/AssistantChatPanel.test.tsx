import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AssistantChatPanel } from '../../components/AssistantChatPanel';
import { describeCatchUpRequest } from '../../utils/catchUp';
import { PseudonymousMessage } from '../../types.internal';
import { clearMatchMedia, mockMatchMedia } from '../../test-utils/matchMedia';

// Mock message components. A module can only be mocked once per test file — later jest.mock
// calls for this same path inside individual tests are silently ineffective — so this top-level
// mock must itself forward anything a test wants to inspect, including initialSelectedPrompt.
jest.mock('../../components/messages', () => ({
  AssistantMessage: ({ message, initialSelectedPrompt }: any) => {
    const messageText = typeof message.body === 'string' ? message.body : message.body?.text || '';
    return (
      <div data-testid="assistant-message" data-initial-prompt={initialSelectedPrompt}>
        {messageText}
      </div>
    );
  },
  UserMessage: ({ message }: any) => {
    const messageText = typeof message.body === 'string' ? message.body : message.body?.text || '';
    return <div data-testid="user-message">{messageText}</div>;
  },
  CatchUpSummaryMessage: ({ message, onShowInTranscript }: any) => (
    <div data-testid="catch-up-summary-message">
      {message.body.inShort}
      {onShowInTranscript && (
        <button onClick={() => onShowInTranscript({ chunkIds: message.body.chunkIds })}>Show in transcript</button>
      )}
    </div>
  ),
  UnpackExplanationMessage: ({ message, onShowInTranscript, visual, onImageClick }: any) => (
    <div data-testid="unpack-explanation-message">
      {message.body.whatTheyreSaying}
      {visual && (
        <button onClick={() => onImageClick('data:image/png;base64,aW1hZ2U=', 'image/png')}>{visual.body.altText}</button>
      )}
      {onShowInTranscript && (
        <button onClick={() => onShowInTranscript({ chunkIds: message.body.chunkIds, range: message.body.range })}>
          Show in transcript
        </button>
      )}
    </div>
  ),
}));

// Mock ModSuggestButton so we can inspect submitted/onSubmit props
jest.mock('../../components/messages/ModSuggestButton', () => ({
  ModSuggestButton: ({ submitted, onSubmit }: any) => (
    <button data-testid="mod-suggest-button" data-submitted={submitted} onClick={onSubmit}>
      {submitted ? 'Submitted' : 'Moderator'}
    </button>
  ),
}));

// Mock MessageFeedback component
jest.mock('../../components/MessageFeedback', () => ({
  MessageFeedback: ({ messageId, initialRating, onPopulateFeedbackText, onSendFeedbackRating }: any) => (
    <div data-testid="message-feedback" data-message-id={messageId} data-initial-rating={initialRating}>
      <button data-testid="rating-button-3" onClick={() => onSendFeedbackRating?.(messageId, 3)}>
        3
      </button>
      <button
        data-testid="say-more-button"
        onClick={() =>
          onPopulateFeedbackText?.({
            prefix: `/feedback|Text|${messageId}|`,
            icon: null,
            label: 'Feedback Mode',
          })
        }
      >
        Say more
      </button>
    </div>
  ),
}));

// Mock MessageInput component
jest.mock('../../components/MessageInput', () => ({
  MessageInput: ({
    onSendMessage,
    waitingForResponse,
    focusOnMount,
    focusRequest,
    label,
    placeholder,
    phonePlaceholder,
    catchUp,
  }: any) => (
    <div
      data-testid="message-input"
      data-focus-on-mount={!!focusOnMount}
      data-focus-request={focusRequest ?? 0}
      data-label={label}
      data-placeholder={placeholder}
      data-phone-placeholder={phonePlaceholder}
    >
      {catchUp && (
        <button type="button" onClick={catchUp.onCatchUp} aria-disabled={catchUp.sent}>
          Catch me up
        </button>
      )}
      <input
        data-testid="message-input-field"
        placeholder="Write a Comment"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.currentTarget.value) {
            onSendMessage(e.currentTarget.value);
            e.currentTarget.value = '';
          }
        }}
        disabled={waitingForResponse}
      />
    </div>
  ),
}));

describe('AssistantChatPanel', () => {
  const mockOnSendMessage = jest.fn();
  const mockOnExitControlledMode = jest.fn();
  const mockOnPromptSelect = jest.fn();
  const mockEnterControlledMode = jest.fn();
  const mockSendFeedbackRating = jest.fn();

  const baseProps = {
    messages: [],
    pseudonym: 'test-user',
    waitingForResponse: false,
    controlledMode: null,
    slashCommands: [],
    eventName: 'Tech Summit',
    botName: 'Berkie',
    onSendMessage: mockOnSendMessage,
    onExitControlledMode: mockOnExitControlledMode,
    onPromptSelect: mockOnPromptSelect,
    enterControlledMode: mockEnterControlledMode,
    sendFeedbackRating: mockSendFeedbackRating,
    userId: 'test-user-id',
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders without messages', () => {
    render(<AssistantChatPanel {...baseProps} />);

    expect(screen.getByTestId('message-input')).toBeInTheDocument();
    expect(screen.queryByTestId('assistant-message')).not.toBeInTheDocument();
  });

  describe('Catch me up', () => {
    it('offers Catch me up beside the message box when the page passes it', async () => {
      const onCatchUp = jest.fn();
      render(<AssistantChatPanel {...baseProps} catchUp={{ onCatchUp, sent: false }} />);

      await userEvent.click(screen.getByRole('button', { name: 'Catch me up' }));

      expect(screen.getByTestId('message-input')).toContainElement(screen.getByRole('button', { name: 'Catch me up' }));
      expect(onCatchUp).toHaveBeenCalledTimes(1);
    });

    it('leaves Catch me up out when the page does not pass it', () => {
      render(<AssistantChatPanel {...baseProps} />);

      expect(screen.queryByRole('button', { name: 'Catch me up' })).not.toBeInTheDocument();
    });
  });

  it('names the message box after the bot and uses the same words as its placeholder', () => {
    render(<AssistantChatPanel {...baseProps} botName="Ada" />);

    const box = screen.getByTestId('message-input');
    expect(box).toHaveAttribute('data-label', 'Message Ada');
    expect(box).toHaveAttribute('data-placeholder', 'Message Ada');
    expect(box).not.toHaveAttribute('data-phone-placeholder');
  });

  it('asks the message box to take focus when the panel opens for a keyboard user', () => {
    render(<AssistantChatPanel {...baseProps} focusInputOnMount />);

    expect(screen.getByTestId('message-input')).toHaveAttribute('data-focus-on-mount', 'true');
  });

  describe('on a touch screen', () => {
    afterEach(clearMatchMedia);

    it('focuses the heading instead, so the on-screen keyboard stays down', () => {
      mockMatchMedia((query) => query === '(pointer: coarse)');
      render(<AssistantChatPanel {...baseProps} focusInputOnMount />);

      expect(screen.getByTestId('message-input')).toHaveAttribute('data-focus-on-mount', 'false');
      expect(screen.getByRole('heading', { name: /Welcome to/ })).toHaveFocus();
    });
  });

  it('shows a notice above the messages, outside the live message list', () => {
    render(<AssistantChatPanel {...baseProps} notice={<p>Full description sent here</p>} />);

    const notice = screen.getByText('Full description sent here');
    expect(notice.closest('[aria-live]')).toBeNull();
    expect(notice.compareDocumentPosition(screen.getByText(/Welcome to/))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('renders assistant messages', () => {
    const messages = [
      {
        id: '1',
        pseudonym: 'Event Assistant',
        createdAt: '2025-10-17T12:00:00Z',
        body: 'Hello, how can I help?',
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    render(<AssistantChatPanel {...baseProps} messages={messages} />);

    expect(screen.getByText('Hello, how can I help?')).toBeInTheDocument();
    expect(screen.getByTestId('assistant-message')).toBeInTheDocument();
  });

  it('renders a leftover jargon message as a plain assistant reply', () => {
    const messages = [
      {
        id: 'jargon-1',
        pseudonym: 'Jargon Filter Agent',
        createdAt: '2025-10-17T12:00:00Z',
        body: {
          type: 'jargon_clarification',
          text: 'An SLO is a target for how reliable a service should be.',
          sourceText: 'Our SLOs are defined in terms of error budget.',
        },
        channels: ['direct-user-1-jargon-agent-1'],
        conversation: 'conv-1',
        pseudonymId: 'jargon-agent-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    render(<AssistantChatPanel {...baseProps} messages={messages} />);

    expect(screen.getByTestId('assistant-message')).toHaveTextContent(
      'An SLO is a target for how reliable a service should be.',
    );
  });

  it('renders user messages', () => {
    const messages = [
      {
        id: '2',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:01:00Z',
        body: { text: 'I need help' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    render(<AssistantChatPanel {...baseProps} messages={messages} />);

    expect(screen.getByText('I need help')).toBeInTheDocument();
  });

  it('suppresses moderator_submitted messages from the list', () => {
    const messages = [
      {
        id: '1',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:00:00Z',
        body: 'My question',
        channels: ['participant'],
        conversation: 'conv-1',
        pseudonymId: 'tu-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
      {
        id: '2',
        pseudonym: 'Event Assistant',
        createdAt: '2025-10-17T12:01:00Z',
        body: { type: 'moderator_submitted', text: 'Your message has been submitted.', message: '1' },
        channels: ['participant'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    render(<AssistantChatPanel {...baseProps} messages={messages} />);

    expect(screen.queryByText('Your message has been submitted.')).not.toBeInTheDocument();
  });

  describe('Moderator suggest button', () => {
    const baseMsg = {
      channels: ['participant'],
      conversation: 'conv-1',
      pseudonymId: 'tu-1',
      fromAgent: false,
      pause: false,
      visible: true,
      upVotes: [],
      downVotes: [],
    };

    it('shows the mod suggest button on a question flagged by the assistant', () => {
      const messages = [
        {
          id: 'q1',
          pseudonym: 'test-user',
          createdAt: '2025-10-17T12:00:00Z',
          body: 'Why is the sky blue?',
          ...baseMsg,
        },
        {
          id: 'a1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:01:00Z',
          body: { text: 'Great question!', moderatorSuggested: true, message: 'q1' },
          channels: ['participant'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<AssistantChatPanel {...baseProps} messages={messages} />);

      const btn = screen.getByTestId('mod-suggest-button');
      expect(btn).toBeInTheDocument();
      expect(btn).toHaveAttribute('data-submitted', 'false');
    });

    it('sends /escalate <questionId> when the button is clicked', async () => {
      const user = userEvent.setup();
      const messages = [
        {
          id: 'q1',
          pseudonym: 'test-user',
          createdAt: '2025-10-17T12:00:00Z',
          body: 'Why is the sky blue?',
          ...baseMsg,
        },
        {
          id: 'a1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:01:00Z',
          body: { text: 'Great question!', moderatorSuggested: true, message: 'q1' },
          channels: ['participant'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<AssistantChatPanel {...baseProps} messages={messages} />);

      await user.click(screen.getByTestId('mod-suggest-button'));
      expect(mockOnSendMessage).toHaveBeenCalledWith('/escalate q1');
    });

    it('shows the button in submitted state after /escalate confirmation arrives', () => {
      const escalateMsg = {
        id: 'esc1',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:02:00Z',
        body: { command: 'escalate', text: 'q1' },
        ...baseMsg,
      };
      const messages = [
        {
          id: 'q1',
          pseudonym: 'test-user',
          createdAt: '2025-10-17T12:00:00Z',
          body: 'Why is the sky blue?',
          ...baseMsg,
        },
        {
          id: 'a1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:01:00Z',
          body: { text: 'Great question!', moderatorSuggested: true, message: 'q1' },
          channels: ['participant'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        escalateMsg,
        {
          id: 'conf1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:02:01Z',
          body: { type: 'moderator_submitted', text: 'Submitted.', message: 'q1' },
          channels: ['participant'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<AssistantChatPanel {...baseProps} messages={messages} />);

      const btn = screen.getByTestId('mod-suggest-button');
      expect(btn).toHaveAttribute('data-submitted', 'true');
    });

    it('shows the submitted pill on a message sent with /mod', () => {
      const modMsg = {
        id: 'mod1',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:00:00Z',
        body: '/mod',
        ...baseMsg,
      };
      const messages = [
        modMsg,
        {
          id: 'conf1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:30Z',
          body: { type: 'moderator_submitted', text: 'Submitted.', message: 'mod1' },
          channels: ['participant'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<AssistantChatPanel {...baseProps} messages={messages} />);

      const btn = screen.getByTestId('mod-suggest-button');
      expect(btn).toBeInTheDocument();
      expect(btn).toHaveAttribute('data-submitted', 'true');
    });

    it('does not show the mod suggest button on messages without a suggestion', () => {
      const messages = [
        {
          id: 'q1',
          pseudonym: 'test-user',
          createdAt: '2025-10-17T12:00:00Z',
          body: 'A regular question',
          ...baseMsg,
        },
        {
          id: 'a1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:01:00Z',
          body: 'A regular answer',
          channels: ['participant'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<AssistantChatPanel {...baseProps} messages={messages} />);

      expect(screen.queryByTestId('mod-suggest-button')).not.toBeInTheDocument();
    });

    it('hides /escalate command messages from the list', () => {
      const messages = [
        {
          id: 'q1',
          pseudonym: 'test-user',
          createdAt: '2025-10-17T12:00:00Z',
          body: 'Why is the sky blue?',
          ...baseMsg,
        },
        {
          id: 'esc1',
          pseudonym: 'test-user',
          createdAt: '2025-10-17T12:01:00Z',
          body: { command: 'escalate', text: 'q1' },
          ...baseMsg,
        },
      ];

      render(<AssistantChatPanel {...baseProps} messages={messages} />);

      const userMessages = screen.getAllByTestId('user-message');
      expect(userMessages).toHaveLength(1);
      expect(screen.getByText('Why is the sky blue?')).toBeInTheDocument();
    });
  });

  it('shows source context for multimodal messages with sourceMessage', () => {
    const messages = [
      {
        id: '1',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'What is the schedule?' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'tu-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
      {
        id: '2',
        pseudonym: 'Event Assistant',
        createdAt: '2025-10-17T12:01:00Z',
        body: {
          text: '',
          sourceMessage: '1',
          media: [
            {
              type: 'image',
              data: 'base64imagedata',
              mimeType: 'image/png',
            },
          ],
        },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    render(<AssistantChatPanel {...baseProps} messages={messages} />);

    // Original question appears twice: once in the message list, once in source context
    const questionTexts = screen.getAllByText('What is the schedule?');
    expect(questionTexts.length).toBeGreaterThanOrEqual(1);

    // Source context should show "In reply to:"
    expect(screen.getByText(/In reply to:/)).toBeInTheDocument();
  });

  it('truncates long source messages in context display', () => {
    const longMessage = 'This is a very long message that exceeds sixty characters and should be truncated';
    const messages = [
      {
        id: '1',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: longMessage },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'tu-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
      {
        id: '2',
        pseudonym: 'Event Assistant',
        createdAt: '2025-10-17T12:01:00Z',
        body: {
          text: '',
          sourceMessage: '1',
          media: [
            {
              type: 'image',
              data: 'base64imagedata',
              mimeType: 'image/png',
            },
          ],
        },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    render(<AssistantChatPanel {...baseProps} messages={messages} />);

    // Full message appears in the message list
    expect(screen.getByText(longMessage)).toBeInTheDocument();

    // Context should show truncated version with ellipsis (60 chars + "...")
    expect(screen.getByText(/In reply to:/)).toBeInTheDocument();
    expect(screen.getByText('This is a very long message that exceeds sixty characters an...')).toBeInTheDocument();
  });

  it('filters out replies to singleChoice prompts', () => {
    const messages = [
      {
        id: '1',
        pseudonym: 'Event Assistant',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Choose an option:' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
        prompt: {
          type: 'singleChoice' as const,
          options: [
            { label: 'Option A', value: 'a' },
            { label: 'Option B', value: 'b' },
          ],
        },
      },
      {
        id: '2',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:01:00Z',
        body: { text: 'Option A' },
        channels: ['user'],
        answersPrompt: '1',
        conversation: 'conv-1',
        pseudonymId: 'tu-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    render(<AssistantChatPanel {...baseProps} messages={messages} />);

    // There should be only one instance of "Choose an option:" - the prompt message
    const promptMessages = screen.getAllByText('Choose an option:');
    expect(promptMessages).toHaveLength(1);

    // The response "Option A" should not be visible
    expect(screen.queryByText('Option A')).not.toBeInTheDocument();
  });

  it('filters out messages that have answersPrompt property', () => {
    const messages = [
      {
        id: '1',
        pseudonym: 'Event Assistant',
        createdAt: '2025-10-17T12:00:00Z',
        body: 'Would you like more information?',
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
        prompt: {
          type: 'singleChoice' as const,
          options: [
            { label: 'Yes', value: 'yes' },
            { label: 'No', value: 'no' },
          ],
        },
      },
      {
        id: '2',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:01:00Z',
        body: 'Yes',
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'tu-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
        answersPrompt: '1',
      },
      {
        id: '3',
        pseudonym: 'Event Assistant',
        createdAt: '2025-10-17T12:02:00Z',
        body: 'Here is more information...',
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    render(<AssistantChatPanel {...baseProps} messages={messages} />);

    // Prompt question should be visible
    expect(screen.getByText('Would you like more information?')).toBeInTheDocument();

    // Response with answersPrompt should be filtered out
    expect(screen.queryByText('Yes')).not.toBeInTheDocument();

    // Follow-up message should be visible
    expect(screen.getByText('Here is more information...')).toBeInTheDocument();
  });

  it('passes initialSelectedPrompt to AssistantMessage when a response exists', () => {
    const messages = [
      {
        id: 'prompt-1',
        pseudonym: 'Event Assistant',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Do you need help?', type: 'warmUpQuestion' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
        prompt: {
          type: 'singleChoice' as const,
          options: [
            { label: 'Yes', value: 'yes' },
            { label: 'No', value: 'no' },
          ],
        },
      },
      {
        id: 'response-1',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:01:00Z',
        body: 'Yes',
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'tu-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
        answersPrompt: 'prompt-1',
      },
    ];

    render(<AssistantChatPanel {...baseProps} messages={messages} />);

    // The prompt message should be visible, with its prior answer passed through
    expect(screen.getByText('Do you need help?')).toBeInTheDocument();
    expect(screen.getByTestId('assistant-message')).toHaveAttribute('data-initial-prompt', 'Yes');

    // The response message should be filtered out of the normal message stream, not rendered as its own bubble
    expect(screen.queryByTestId('user-message')).not.toBeInTheDocument();
  });

  it('passes initialSelectedPrompt to AssistantMessage for a text prompt too, not just singleChoice', () => {
    const messages = [
      {
        id: 'prompt-1',
        pseudonym: 'Event Assistant',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'What questions do you have?', type: 'warmUpQuestion' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
        prompt: {
          type: 'text' as const,
        },
      },
      {
        id: 'response-1',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:01:00Z',
        body: 'How does the new policy affect existing contracts?',
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'tu-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
        answersPrompt: 'prompt-1',
      },
    ];

    render(<AssistantChatPanel {...baseProps} messages={messages} />);

    const assistantMessageEl = screen.getByTestId('assistant-message');
    expect(assistantMessageEl).toHaveAttribute('data-initial-prompt', 'How does the new policy affect existing contracts?');

    // The response message should be filtered out of the normal message stream, not rendered as its own bubble
    expect(screen.queryByTestId('user-message')).not.toBeInTheDocument();
  });

  it('shows loading indicator when waiting for response', () => {
    const messages = [
      {
        id: '1',
        pseudonym: 'Event Assistant',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Hello' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
      {
        id: '2',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:01:00Z',
        body: { text: 'Tell me more' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'tu-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    const { container } = render(<AssistantChatPanel {...baseProps} messages={messages} waitingForResponse={true} />);

    // Should show animated SVG bot loading indicator below the user's message
    const loadingIndicator = container.querySelector('.animate-bounce');
    expect(loadingIndicator).toBeInTheDocument();
  });

  it('calls onSendMessage when user sends a message', async () => {
    const user = userEvent.setup();

    render(<AssistantChatPanel {...baseProps} />);

    const input = screen.getByTestId('message-input-field');

    await user.type(input, 'Test message');
    await user.keyboard('{Enter}');

    expect(mockOnSendMessage).toHaveBeenCalledWith('Test message');
  });

  it('calls sendFeedbackRating when rating button is clicked', async () => {
    const user = userEvent.setup();

    const messages = [
      {
        id: '1',
        pseudonym: 'Event Assistant',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Hello' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    const feedbackConfig = {
      eligibleMessageIds: new Set(['1']),
      messageRatings: new Map(),
      onPopulateFeedbackText: mockEnterControlledMode,
      onSendRating: mockSendFeedbackRating,
    };

    render(<AssistantChatPanel {...baseProps} messages={messages} feedbackConfig={feedbackConfig} />);

    const ratingButton = screen.getByTestId('rating-button-3');
    await user.click(ratingButton);

    expect(mockSendFeedbackRating).toHaveBeenCalledWith('1', 3);
  });

  it("calls enterControlledMode when 'Say more' is clicked", async () => {
    const user = userEvent.setup();

    const messages = [
      {
        id: '1',
        pseudonym: 'Event Assistant',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Hello' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    const feedbackConfig = {
      eligibleMessageIds: new Set(['1']),
      messageRatings: new Map(),
      onPopulateFeedbackText: mockEnterControlledMode,
      onSendRating: mockSendFeedbackRating,
    };

    render(<AssistantChatPanel {...baseProps} messages={messages} feedbackConfig={feedbackConfig} />);

    const sayMoreButton = screen.getByTestId('say-more-button');
    await user.click(sayMoreButton);

    expect(mockEnterControlledMode).toHaveBeenCalledWith(
      expect.objectContaining({
        prefix: '/feedback|Text|1|',
        label: 'Feedback Mode',
      }),
    );
  });

  it('scrolls to bottom when new messages arrive', async () => {
    const { rerender, container } = render(<AssistantChatPanel {...baseProps} messages={[]} />);

    // Get the scrollable messages container
    const messagesContainer = container.querySelector('.overflow-y-auto');

    // Mock scrollTop and scrollHeight
    Object.defineProperty(messagesContainer, 'scrollHeight', {
      configurable: true,
      value: 1000,
    });

    const scrollTopSpy = jest.fn();
    Object.defineProperty(messagesContainer, 'scrollTop', {
      configurable: true,
      set: scrollTopSpy,
      get: () => 0,
    });

    const newMessages = [
      {
        id: '1',
        pseudonym: 'Event Assistant',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'New message' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    rerender(<AssistantChatPanel {...baseProps} messages={newMessages} />);

    await waitFor(() => {
      expect(scrollTopSpy).toHaveBeenCalledWith(1000);
    });
  });

  it('parses message body correctly for string input', () => {
    const messages = [
      {
        id: '1',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:00:00Z',
        body: 'Simple string message',
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    render(<AssistantChatPanel {...baseProps} messages={messages} />);

    expect(screen.getByText('Simple string message')).toBeInTheDocument();
  });

  it('parses message body correctly for object input', () => {
    const messages = [
      {
        id: '1',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Object message', someField: 'value' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    render(<AssistantChatPanel {...baseProps} messages={messages} />);

    expect(screen.getByText('Object message')).toBeInTheDocument();
  });

  describe('Visual message handling (media)', () => {
    it('passes media prop to AssistantMessage component', () => {
      // Need to update the mock to capture the media prop
      const mockAssistantMessage = jest.fn(({ message, media }: any) => {
        const messageText = typeof message.body === 'string' ? message.body : message.body?.text || '';
        return (
          <div data-testid="assistant-message" data-has-media={!!media}>
            {messageText}
          </div>
        );
      });

      jest.mock('../../components/messages', () => ({
        AssistantMessage: mockAssistantMessage,
        UserMessage: ({ message }: any) => {
          const messageText = typeof message.body === 'string' ? message.body : message.body?.text || '';
          return <div data-testid="user-message">{messageText}</div>;
        },
      }));

      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: {
            text: "Here's an image",
            media: [
              {
                type: 'image',
                data: 'base64data',
                mimeType: 'image/png',
              },
            ],
          },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<AssistantChatPanel {...baseProps} messages={messages} />);

      expect(screen.getByText("Here's an image")).toBeInTheDocument();
    });

    it('parses media from message body object', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: {
            text: 'Check this out',
            media: [
              {
                type: 'image',
                data: 'imagedata',
                mimeType: 'image/png',
              },
            ],
          },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<AssistantChatPanel {...baseProps} messages={messages} />);

      expect(screen.getByText('Check this out')).toBeInTheDocument();
      expect(screen.getByTestId('assistant-message')).toBeInTheDocument();
    });

    it('handles messages with multiple media items', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: {
            text: 'Multiple images',
            media: [
              {
                type: 'image',
                data: 'image1',
                mimeType: 'image/png',
              },
              {
                type: 'image',
                data: 'image2',
                mimeType: 'image/jpeg',
              },
            ],
          },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<AssistantChatPanel {...baseProps} messages={messages} />);

      expect(screen.getByText('Multiple images')).toBeInTheDocument();
    });

    it('handles messages without media', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: {
            text: 'Just text',
          },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<AssistantChatPanel {...baseProps} messages={messages} />);

      expect(screen.getByText('Just text')).toBeInTheDocument();
    });

    it('handles string body messages (no media)', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: 'Simple string message',
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<AssistantChatPanel {...baseProps} messages={messages} />);

      expect(screen.getByText('Simple string message')).toBeInTheDocument();
    });

    it('parses empty media array correctly', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: {
            text: 'No media',
            media: [],
          },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<AssistantChatPanel {...baseProps} messages={messages} />);

      expect(screen.getByText('No media')).toBeInTheDocument();
    });

    it('parses non-array media value gracefully', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: {
            text: 'Invalid media',
            media: 'not-an-array',
          },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<AssistantChatPanel {...baseProps} messages={messages} />);

      expect(screen.getByText('Invalid media')).toBeInTheDocument();
    });

    it('extracts text from object body with media', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: {
            text: 'Text with media',
            media: [
              {
                type: 'image',
                data: 'data',
                mimeType: 'image/png',
              },
            ],
          },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<AssistantChatPanel {...baseProps} messages={messages} />);

      expect(screen.getByText('Text with media')).toBeInTheDocument();
    });

    it('handles user messages with media in object body', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'test-user',
          createdAt: '2025-10-17T12:00:00Z',
          body: {
            text: 'User uploaded image',
            media: [
              {
                type: 'image',
                data: 'userimage',
                mimeType: 'image/png',
              },
            ],
          },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'tu-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<AssistantChatPanel {...baseProps} messages={messages} />);

      expect(screen.getByText('User uploaded image')).toBeInTheDocument();
    });

    it('does not pass media to non-assistant messages', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'test-user',
          createdAt: '2025-10-17T12:00:00Z',
          body: {
            text: 'User message',
            media: [
              {
                type: 'image',
                data: 'data',
                mimeType: 'image/png',
              },
            ],
          },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'tu-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<AssistantChatPanel {...baseProps} messages={messages} />);

      // User messages are rendered in a plain div without AssistantMessage component
      expect(screen.getByText('User message')).toBeInTheDocument();
      expect(screen.queryByTestId('assistant-message')).not.toBeInTheDocument();
    });
  });

  describe('Timestamp display', () => {
    it('shows timestamp for the first message', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: 'First message',
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const { container } = render(<AssistantChatPanel {...baseProps} messages={messages} />);

      // Check timestamp is displayed
      const timestamps = container.querySelectorAll('.text-gray-400');
      expect(timestamps.length).toBe(1);
    });

    it('hides the timestamp on a message less than 5 minutes after the last one shown', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: 'First message',
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: '2',
          pseudonym: 'test-user',
          createdAt: '2025-10-17T12:01:00Z',
          body: 'Second message',
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'tu-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const { container } = render(<AssistantChatPanel {...baseProps} messages={messages} />);

      const timestamps = container.querySelectorAll('.text-gray-400');
      expect(timestamps.length).toBe(1);
    });

    it('shows the timestamp on a message 5 minutes after the last one shown', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:59:00Z',
          body: 'First message',
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: '2',
          pseudonym: 'test-user',
          createdAt: '2025-10-17T13:04:00Z',
          body: 'Second message',
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'tu-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const { container } = render(<AssistantChatPanel {...baseProps} messages={messages} />);

      const timestamps = container.querySelectorAll('.text-gray-400');
      expect(timestamps.length).toBe(2);
    });

    it('does not show timestamp when messages are in the same minute', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: 'First message',
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: '2',
          pseudonym: 'test-user',
          createdAt: '2025-10-17T12:00:30Z',
          body: 'Second message',
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'tu-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const { container } = render(<AssistantChatPanel {...baseProps} messages={messages} />);

      // Should only show one timestamp (for the first message)
      const timestamps = container.querySelectorAll('.text-gray-400');
      expect(timestamps.length).toBe(1);
    });

    it('suppresses moderator_submitted messages so they do not affect timestamp count', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: 'First message',
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: '2',
          pseudonym: 'test-user',
          createdAt: '2025-10-17T12:01:00Z',
          body: { text: 'Submitted message', type: 'moderator_submitted', message: '1' },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'tu-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const { container } = render(<AssistantChatPanel {...baseProps} messages={messages} />);

      // moderator_submitted is filtered out — only one message renders, one timestamp
      const timestamps = container.querySelectorAll('.text-gray-400');
      expect(timestamps.length).toBe(1);
    });
  });

  describe('Feedback Configuration', () => {
    it('renders feedback UI only for messages in eligibleMessageIds set', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'Message 1' },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: '2',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:01:00Z',
          body: { text: 'Message 2' },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: '3',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:02:00Z',
          body: { text: 'Message 3' },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const feedbackConfig = {
        eligibleMessageIds: new Set(['1', '3']), // Only messages 1 and 3 are eligible
        messageRatings: new Map(),
        onPopulateFeedbackText: mockEnterControlledMode,
        onSendRating: mockSendFeedbackRating,
      };

      render(<AssistantChatPanel {...baseProps} messages={messages} feedbackConfig={feedbackConfig} />);

      // Get all feedback elements
      const feedbackElements = screen.getAllByTestId('message-feedback');

      // Should have 2 feedback elements (for messages 1 and 3)
      expect(feedbackElements).toHaveLength(2);

      // Verify they are for the correct messages
      expect(feedbackElements[0]).toHaveAttribute('data-message-id', '1');
      expect(feedbackElements[1]).toHaveAttribute('data-message-id', '3');
    });

    it('does not render feedback UI when message is not in eligibleMessageIds', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'Message without feedback' },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const feedbackConfig = {
        eligibleMessageIds: new Set<string>(), // No eligible messages
        messageRatings: new Map(),
        onPopulateFeedbackText: mockEnterControlledMode,
        onSendRating: mockSendFeedbackRating,
      };

      render(<AssistantChatPanel {...baseProps} messages={messages} feedbackConfig={feedbackConfig} />);

      // Should not have any feedback elements
      expect(screen.queryByTestId('message-feedback')).not.toBeInTheDocument();
    });

    it('does not render feedback for messages with ineligible types even if fromAgent', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'Intro message', type: 'intro' },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: '2',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:01:00Z',
          body: 'Regular message',
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const feedbackConfig = {
        eligibleMessageIds: new Set(['2']), // Only message 2 is eligible (message 1 excluded by type)
        messageRatings: new Map(),
        onPopulateFeedbackText: mockEnterControlledMode,
        onSendRating: mockSendFeedbackRating,
      };

      render(<AssistantChatPanel {...baseProps} messages={messages} feedbackConfig={feedbackConfig} />);

      const feedbackElements = screen.queryAllByTestId('message-feedback');

      // Should only have 1 feedback element (for message 2)
      expect(feedbackElements).toHaveLength(1);
      expect(feedbackElements[0]).toHaveAttribute('data-message-id', '2');
    });

    it('calls feedbackConfig callbacks when feedback buttons are clicked', async () => {
      const user = userEvent.setup();

      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'Message with feedback' },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const feedbackConfig = {
        eligibleMessageIds: new Set(['1']),
        messageRatings: new Map(),
        onPopulateFeedbackText: mockEnterControlledMode,
        onSendRating: mockSendFeedbackRating,
      };

      render(<AssistantChatPanel {...baseProps} messages={messages} feedbackConfig={feedbackConfig} />);

      // Click rating button
      const ratingButton = screen.getByTestId('rating-button-3');
      await user.click(ratingButton);

      expect(mockSendFeedbackRating).toHaveBeenCalledWith('1', 3);

      // Click "Say more" button
      const sayMoreButton = screen.getByTestId('say-more-button');
      await user.click(sayMoreButton);

      expect(mockEnterControlledMode).toHaveBeenCalledWith(
        expect.objectContaining({
          prefix: '/feedback|Text|1|',
          label: 'Feedback Mode',
        }),
      );
    });

    it('handles empty eligibleMessageIds set', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'Message 1' },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: '2',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:01:00Z',
          body: { text: 'Message 2' },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const feedbackConfig = {
        eligibleMessageIds: new Set<string>(),
        messageRatings: new Map(),
        onPopulateFeedbackText: mockEnterControlledMode,
        onSendRating: mockSendFeedbackRating,
      };

      render(<AssistantChatPanel {...baseProps} messages={messages} feedbackConfig={feedbackConfig} />);

      // No feedback UI should be rendered
      expect(screen.queryByTestId('message-feedback')).not.toBeInTheDocument();
    });

    it('renders feedback for all agent messages when all are in eligibleMessageIds', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'Message 1' },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: '2',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:01:00Z',
          body: { text: 'Message 2' },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const feedbackConfig = {
        eligibleMessageIds: new Set(['1', '2']),
        messageRatings: new Map(),
        onPopulateFeedbackText: mockEnterControlledMode,
        onSendRating: mockSendFeedbackRating,
      };

      render(<AssistantChatPanel {...baseProps} messages={messages} feedbackConfig={feedbackConfig} />);

      const feedbackElements = screen.getAllByTestId('message-feedback');

      // Should have 2 feedback elements
      expect(feedbackElements).toHaveLength(2);
    });

    it('does not render feedback for user messages even if in eligibleMessageIds', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'test-user',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'User message' },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'tu-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: '2',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:01:00Z',
          body: { text: 'Agent message' },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const feedbackConfig = {
        eligibleMessageIds: new Set(['1', '2']),
        messageRatings: new Map(),
        onPopulateFeedbackText: mockEnterControlledMode,
        onSendRating: mockSendFeedbackRating,
      };

      render(<AssistantChatPanel {...baseProps} messages={messages} feedbackConfig={feedbackConfig} />);

      const feedbackElements = screen.queryAllByTestId('message-feedback');

      // Should only have 1 feedback element (for agent message)
      expect(feedbackElements).toHaveLength(1);
      expect(feedbackElements[0]).toHaveAttribute('data-message-id', '2');
    });

    it('passes initial rating from messageRatings to MessageFeedback', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'Agent message' },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const messageRatings = new Map([['1', 'OK']]);
      const feedbackConfig = {
        eligibleMessageIds: new Set(['1']),
        messageRatings,
        onPopulateFeedbackText: mockEnterControlledMode,
        onSendRating: mockSendFeedbackRating,
      };

      render(<AssistantChatPanel {...baseProps} messages={messages} feedbackConfig={feedbackConfig} />);

      const feedbackElement = screen.getByTestId('message-feedback');
      expect(feedbackElement).toHaveAttribute('data-initial-rating', 'OK');
    });
  });

  describe('Threaded Replies', () => {
    it('shows thinking bot icon in main chat when waiting for non-threaded response', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'test-user',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'User question' },
          channels: ['user'],
          conversation: 'conv-1',
          pseudonymId: 'tu-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const { container } = render(<AssistantChatPanel {...baseProps} messages={messages} waitingForResponse={true} />);

      // Should show thinking indicator with bouncing bot icon
      const bouncingIcon = container.querySelector('.animate-bounce');
      expect(bouncingIcon).toBeInTheDocument();
      expect(screen.getByText('thinking...')).toBeInTheDocument();
    });

    it('does not show thinking bot icon in main chat when waiting for threaded reply', () => {
      const parentMessage = {
        id: 'msg1',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Parent message' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'tu-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      const userReply = {
        id: 'reply1',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:01:00Z',
        body: { text: 'Reply in thread' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'tu-1',
        fromAgent: false,
        parentMessage: 'msg1',
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      const { container } = render(
        <AssistantChatPanel {...baseProps} messages={[parentMessage, userReply]} waitingForResponse={true} />,
      );

      // Main chat should NOT show thinking indicator when waiting for threaded reply
      const bouncingIcons = container.querySelectorAll('.animate-bounce');
      expect(bouncingIcons.length).toBe(0);
      expect(screen.queryByText('thinking...')).not.toBeInTheDocument();
    });

    it('organizes messages into parent messages and replies correctly', () => {
      const parentMessage = {
        id: 'msg1',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Parent message' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'tu-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      const reply1 = {
        id: 'reply1',
        pseudonym: 'Event Assistant',
        createdAt: '2025-10-17T12:01:00Z',
        body: { text: 'First reply' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        parentMessage: 'msg1',
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      const reply2 = {
        id: 'reply2',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:02:00Z',
        body: { text: 'Second reply' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'tu-1',
        fromAgent: false,
        parentMessage: 'msg1',
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      render(<AssistantChatPanel {...baseProps} messages={[parentMessage, reply1, reply2]} />);

      // Parent message should be visible in main view
      expect(screen.getByText('Parent message')).toBeInTheDocument();

      // First reply should be shown in preview
      expect(screen.getByText('First reply')).toBeInTheDocument();

      // Should show "+1 more reply" indicator for the second reply
      expect(screen.getByText('+ 1 more reply')).toBeInTheDocument();
    });

    it('filters out prompt response messages from parent messages', () => {
      const promptMessage = {
        id: 'prompt1',
        pseudonym: 'Event Assistant',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Choose an option:' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
        prompt: {
          type: 'singleChoice' as const,
          options: [
            { label: 'Option A', value: 'a' },
            { label: 'Option B', value: 'b' },
          ],
        },
      };

      const promptResponse = {
        id: 'response1',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:01:00Z',
        body: { text: 'Option A' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'tu-1',
        fromAgent: false,
        answersPrompt: 'prompt1',
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      render(<AssistantChatPanel {...baseProps} messages={[promptMessage, promptResponse]} />);

      // Prompt should be visible
      expect(screen.getByText('Choose an option:')).toBeInTheDocument();

      // Response should be filtered out from parent messages
      expect(screen.queryByText('Option A')).not.toBeInTheDocument();
    });

    it('sorts replies by creation time', () => {
      const parentMessage = {
        id: 'msg1',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Parent' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'tu-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      const reply3 = {
        id: 'reply3',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:03:00Z',
        body: { text: 'Third' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'tu-1',
        fromAgent: false,
        parentMessage: 'msg1',
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      const reply1 = {
        id: 'reply1',
        pseudonym: 'Event Assistant',
        createdAt: '2025-10-17T12:01:00Z',
        body: { text: 'First' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        parentMessage: 'msg1',
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      const reply2 = {
        id: 'reply2',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:02:00Z',
        body: { text: 'Second' },
        channels: ['user'],
        conversation: 'conv-1',
        pseudonymId: 'tu-1',
        fromAgent: false,
        parentMessage: 'msg1',
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      render(<AssistantChatPanel {...baseProps} messages={[parentMessage, reply3, reply1, reply2]} />);

      // First reply (chronologically) should be shown in preview
      expect(screen.getByText('First')).toBeInTheDocument();

      // Should show "+2 more replies" indicator for the remaining replies
      expect(screen.getByText('+ 2 more replies')).toBeInTheDocument();
    });
  });

  describe('Unpacker passage card', () => {
    // JSDOM has no layout, so it leaves scrollIntoView out.
    const realScrollIntoView = Element.prototype.scrollIntoView;
    beforeEach(() => {
      Element.prototype.scrollIntoView = jest.fn();
    });
    afterEach(() => {
      Element.prototype.scrollIntoView = realScrollIntoView;
    });

    const unpackExplanation = {
      id: 'answer-1',
      pseudonym: 'Berkie',
      createdAt: '2025-10-17T10:43:05Z',
      body: {
        type: 'unpack_explanation',
        mode: 'passage',
        destination: 'privateChat',
        chunkIds: ['chunk-1'],
        passage: { start: '2025-10-17T10:42:10Z', end: '2025-10-17T10:43:00Z' },
        quote: 'Courts read the Fourth Amendment narrowly.',
        whatTheyreSaying: 'The speaker says courts give phone records less protection.',
        whyItMatters: 'This is why the talk focuses on records.',
        text: 'Plain-text copy',
      },
      bodyType: 'json',
      channels: ['direct-test-user-id-agent-1'],
      conversation: 'conv-1',
      pseudonymId: 'agent-1',
      fromAgent: true,
      pause: false,
      visible: true,
      upVotes: [],
      downVotes: [],
    };

    it('shows an unpack_explanation as the answer card', () => {
      render(<AssistantChatPanel {...baseProps} messages={[unpackExplanation]} />);

      expect(screen.getByTestId('unpack-explanation-message')).toHaveTextContent(
        'The speaker says courts give phone records less protection.',
      );
      expect(screen.queryByTestId('assistant-message')).not.toBeInTheDocument();
    });

    describe('with a visual', () => {
      const cardExpectingVisual = {
        ...unpackExplanation,
        createdAt: new Date().toISOString(),
        body: { ...unpackExplanation.body, expectsVisual: true },
      };
      const visual = {
        id: 'visual-1',
        pseudonym: 'Berkie',
        createdAt: new Date().toISOString(),
        bodyType: 'multimodal',
        body: {
          type: 'unpack_visual',
          sourceMessage: 'answer-1',
          status: 'drawn',
          media: [{ type: 'image', data: 'aW1hZ2U=', mimeType: 'image/png' }],
          altText: 'A timeline of court rulings',
          text: 'Visual for the explanation above: A timeline of court rulings',
        },
        channels: ['direct-test-user-id-agent-1'],
        conversation: 'conv-1',
        pseudonymId: 'agent-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      it('draws the visual inside its card, never as a message of its own', () => {
        render(<AssistantChatPanel {...baseProps} messages={[cardExpectingVisual, visual]} />);

        const card = screen.getByTestId('unpack-explanation-message');
        expect(within(card).getByText('A timeline of court rulings')).toBeInTheDocument();
        expect(screen.getAllByText('A timeline of court rulings')).toHaveLength(1);
        expect(screen.queryByText(/Visual for the explanation above/)).not.toBeInTheDocument();
      });

      it('opens the visual full size', async () => {
        render(<AssistantChatPanel {...baseProps} messages={[cardExpectingVisual, visual]} />);

        await userEvent.click(screen.getByRole('button', { name: 'A timeline of court rulings' }));

        expect(await screen.findByRole('dialog')).toBeInTheDocument();
      });

      it('shows nothing for a visual whose card is gone', () => {
        render(<AssistantChatPanel {...baseProps} messages={[visual]} />);

        expect(screen.queryByText('A timeline of court rulings')).not.toBeInTheDocument();
        expect(screen.queryByText(/Visual for the explanation above/)).not.toBeInTheDocument();
      });
    });

    it('leaves a Catch me up answer out of the passage card', () => {
      const catchUpAnswer = {
        ...unpackExplanation,
        body: { ...unpackExplanation.body, mode: 'lastMinute', requestMessage: 'request-1' },
      };

      render(<AssistantChatPanel {...baseProps} messages={[catchUpAnswer]} />);

      expect(screen.queryByTestId('unpack-explanation-message')).not.toBeInTheDocument();
    });

    // JSDOM has no layout, so each test places the card 300px below the top of the message list.
    const listScrollTops: number[] = [];
    const realGetBoundingClientRect = Element.prototype.getBoundingClientRect;
    const realScrollTop = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!;
    const fakeCardLayout = () => {
      beforeEach(() => {
        listScrollTops.length = 0;
        Element.prototype.getBoundingClientRect = function (this: Element) {
          const isCard = this.id.startsWith('private-chat-message-');
          const top = isCard ? 400 : this.classList.contains('overflow-y-auto') ? 100 : 0;
          return { top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) };
        };
        Object.defineProperty(Element.prototype, 'scrollTop', {
          configurable: true,
          get: () => 0,
          set(this: Element, value: number) {
            if (this.classList.contains('overflow-y-auto')) listScrollTops.push(value);
          },
        });
      });
      afterEach(() => {
        Element.prototype.getBoundingClientRect = realGetBoundingClientRect;
        Object.defineProperty(Element.prototype, 'scrollTop', realScrollTop);
      });
    };

    describe('opening Private Chat at a card', () => {
      fakeCardLayout();

      it('scrolls to the card and moves focus to it, then says it is done', async () => {
        const onFocusMessageHandled = jest.fn();
        render(
          <AssistantChatPanel
            {...baseProps}
            messages={[unpackExplanation]}
            focusMessageId="answer-1"
            onFocusMessageHandled={onFocusMessageHandled}
          />,
        );

        const card = screen.getByTestId('unpack-explanation-message').parentElement!;
        await waitFor(() => expect(card).toHaveFocus());
        expect(listScrollTops.at(-1)).toBe(300);
        expect(card.scrollIntoView).not.toHaveBeenCalled();
        expect(onFocusMessageHandled).toHaveBeenCalled();
      });

      it("waits for a card that hasn't loaded yet", async () => {
        const onFocusMessageHandled = jest.fn();
        const { rerender } = render(
          <AssistantChatPanel
            {...baseProps}
            messages={[]}
            focusMessageId="answer-1"
            onFocusMessageHandled={onFocusMessageHandled}
          />,
        );
        expect(onFocusMessageHandled).not.toHaveBeenCalled();

        rerender(
          <AssistantChatPanel
            {...baseProps}
            messages={[unpackExplanation]}
            focusMessageId="answer-1"
            onFocusMessageHandled={onFocusMessageHandled}
          />,
        );

        await waitFor(() => expect(screen.getByTestId('unpack-explanation-message').parentElement).toHaveFocus());
      });

      it("holds focus in Private Chat while the card hasn't loaded, so it doesn't fall to the page", async () => {
        render(<AssistantChatPanel {...baseProps} messages={[]} focusMessageId="answer-1" />);

        await waitFor(() => expect(screen.getByRole('heading', { name: /Welcome to/ })).toHaveFocus());
      });
    });

    describe('when a new card arrives', () => {
      fakeCardLayout();

      it('scrolls the message list to the top of the card instead of the bottom of the chat', async () => {
        const { rerender } = render(<AssistantChatPanel {...baseProps} messages={[]} />);

        rerender(<AssistantChatPanel {...baseProps} messages={[unpackExplanation]} />);

        await waitFor(() => expect(listScrollTops.at(-1)).toBe(300));
      });

      it('opens Private Chat at the top of the card when it is the newest message', async () => {
        render(<AssistantChatPanel {...baseProps} messages={[unpackExplanation]} />);

        await waitFor(() => expect(listScrollTops.at(-1)).toBe(300));
      });

      it('scrolls only the message list, so a banner above it and the input below stay in place', async () => {
        render(<AssistantChatPanel {...baseProps} messages={[unpackExplanation]} notice={<div>Sent</div>} />);

        await waitFor(() => expect(listScrollTops.at(-1)).toBe(300));
        expect(screen.getByTestId('unpack-explanation-message').parentElement!.scrollIntoView).not.toHaveBeenCalled();
      });
    });

    describe('Show in transcript', () => {
      const range = { startMessageId: 'chunk-1', startOffset: 0, endMessageId: 'chunk-1', endOffset: 12 };
      const card = { ...unpackExplanation, body: { ...unpackExplanation.body, range } };
      const transcriptChunk = { ...unpackExplanation, id: 'chunk-1', body: 'Courts read the Fourth Amendment narrowly.' };

      it("links the card to its passage when the passage's first chunk is in the transcript", async () => {
        const onShowInTranscript = jest.fn();
        render(
          <AssistantChatPanel
            {...baseProps}
            messages={[card]}
            transcriptChunks={[transcriptChunk]}
            onShowInTranscript={onShowInTranscript}
          />,
        );

        await userEvent.click(screen.getByRole('button', { name: 'Show in transcript' }));

        expect(onShowInTranscript).toHaveBeenCalledWith({ chunkIds: ['chunk-1'], range });
      });

      it("leaves the link out when the passage isn't in the transcript, so it can't scroll to nothing", () => {
        render(<AssistantChatPanel {...baseProps} messages={[card]} transcriptChunks={[]} onShowInTranscript={jest.fn()} />);

        expect(screen.queryByRole('button', { name: 'Show in transcript' })).not.toBeInTheDocument();
      });

      it('leaves the link out when the page has no transcript to show', () => {
        render(<AssistantChatPanel {...baseProps} messages={[card]} transcriptChunks={[transcriptChunk]} />);

        expect(screen.queryByRole('button', { name: 'Show in transcript' })).not.toBeInTheDocument();
      });
    });
  });

  describe('Catch me up', () => {
    const localTime = (hours: number, minutes: number, seconds = 0) =>
      new Date(2025, 9, 17, hours, minutes, seconds).toISOString();

    const makeMessage = (overrides: Record<string, unknown>) =>
      ({
        body: '',
        pseudonym: 'test-user',
        pseudonymId: 'tu-1',
        fromAgent: false,
        bodyType: 'json',
        channels: ['direct-test-user-id-agent-1'],
        conversation: 'conv-1',
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
        ...overrides,
      }) as PseudonymousMessage;

    const transcriptChunks = [
      makeMessage({ id: 'chunk-1', body: 'Courts read the Fourth Amendment narrowly.', createdAt: localTime(10, 43, 20) }),
      makeMessage({ id: 'chunk-2', body: { text: 'Metadata gets less protection.' }, createdAt: localTime(10, 45) }),
    ];

    const catchUpRequest = makeMessage({
      id: 'request-1',
      pseudonym: 'test-user',
      pseudonymId: 'tu-1',
      fromAgent: false,
      createdAt: localTime(10, 45, 5),
      body: {
        type: 'unpack_request',
        mode: 'lastMinute',
        text: 'The last 60 seconds · 2 passages, 10:43 to 10:45 AM',
        chunkIds: ['chunk-1', 'chunk-missing', 'chunk-2'],
        destination: 'privateChat',
      },
    });

    const catchUpSummary = makeMessage({
      id: 'summary-1',
      pseudonym: 'Berkie',
      pseudonymId: 'agent-1',
      fromAgent: true,
      createdAt: localTime(10, 45, 20),
      body: {
        type: 'catch_up_summary',
        requestMessage: 'request-1',
        chunkIds: ['chunk-1', 'chunk-2'],
        passage: { start: localTime(10, 43, 20), end: localTime(10, 45) },
        earlierSpeech: false,
        inShort: 'The speaker argued that phone records get less protection.',
        whatTheyCovered: ['Metadata', 'A 1979 case'],
        comingUp: null,
        text: 'Plain-text copy',
      },
    });

    const makeRefusal = (id: string, reason: string) =>
      makeMessage({
        id,
        pseudonym: 'Berkie',
        pseudonymId: 'agent-1',
        fromAgent: true,
        createdAt: localTime(10, 46),
        body: { type: 'catch_up_refused', requestMessage: 'request-1', reason, text: `Refused because ${reason}.` },
      });

    // Newer ICU versions put a narrow no-break space before AM and PM.
    const plainSpaces = (text: string) => text.replace(/ /g, ' ');

    it('leaves Catch me up to the transcript panel', () => {
      render(<AssistantChatPanel {...baseProps} onCatchUp={jest.fn()} />);

      expect(screen.queryByRole('button', { name: 'Catch me up' })).not.toBeInTheDocument();
    });

    it('links a summary to its passages when the first one is in the transcript', async () => {
      const onShowInTranscript = jest.fn();
      render(
        <AssistantChatPanel
          {...baseProps}
          messages={[catchUpSummary]}
          transcriptChunks={transcriptChunks}
          onShowInTranscript={onShowInTranscript}
        />,
      );

      await userEvent.click(screen.getByRole('button', { name: 'Show in transcript' }));

      expect(onShowInTranscript).toHaveBeenCalledWith({ chunkIds: ['chunk-1', 'chunk-2'] });
    });

    it("leaves a summary's link out when its passages aren't in the transcript", () => {
      render(
        <AssistantChatPanel
          {...baseProps}
          messages={[catchUpSummary]}
          transcriptChunks={[]}
          onShowInTranscript={jest.fn()}
        />,
      );

      expect(screen.queryByRole('button', { name: 'Show in transcript' })).not.toBeInTheDocument();
    });

    it('shows a catch-up request as a bubble listing each passage with its time', () => {
      render(<AssistantChatPanel {...baseProps} messages={[catchUpRequest]} transcriptChunks={transcriptChunks} />);

      expect(screen.getByText('Catch me up')).toBeInTheDocument();
      expect(
        screen.getByText(
          plainSpaces(describeCatchUpRequest({ passages: transcriptChunks, requestedCount: 3, earlierSpeech: false })),
        ),
      ).toBeInTheDocument();
      expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
        expect.stringMatching(/^10:43\sAM\s*Courts read the Fourth Amendment narrowly\.$/),
        expect.stringMatching(/^10:45\sAM\s*Metadata gets less protection\.$/),
      ]);
      expect(screen.queryByTestId('user-message')).not.toBeInTheDocument();
    });

    it('says nothing new was said when the summary reports earlier speech', () => {
      const earlierSpeechSummary = makeMessage({
        ...catchUpSummary,
        body: { ...catchUpSummary.body, earlierSpeech: true },
      });
      render(
        <AssistantChatPanel
          {...baseProps}
          messages={[catchUpRequest, earlierSpeechSummary]}
          transcriptChunks={transcriptChunks}
        />,
      );

      expect(
        screen.getByText(
          plainSpaces(describeCatchUpRequest({ passages: transcriptChunks, requestedCount: 3, earlierSpeech: true })),
        ),
      ).toBeInTheDocument();
    });

    it('lists a passage once even when the request names it twice', () => {
      const repeatedRequest = makeMessage({
        ...catchUpRequest,
        body: { ...catchUpRequest.body, chunkIds: ['chunk-1', 'chunk-1'] },
      });
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

      render(<AssistantChatPanel {...baseProps} messages={[repeatedRequest]} transcriptChunks={transcriptChunks} />);

      expect(screen.getAllByRole('listitem')).toHaveLength(1);
      expect(consoleError).not.toHaveBeenCalled();
      consoleError.mockRestore();
    });

    it('lists a passage without a time when the chunk has none', () => {
      const untimedChunk = makeMessage({ id: 'chunk-1', body: 'Courts read the Fourth Amendment narrowly.' });

      render(<AssistantChatPanel {...baseProps} messages={[catchUpRequest]} transcriptChunks={[untimedChunk]} />);

      expect(screen.getByRole('listitem')).toHaveTextContent(/^Courts read the Fourth Amendment narrowly\.$/);
    });

    it('shows only the heading when the request names no passages', () => {
      const emptyRequest = makeMessage({ ...catchUpRequest, body: { ...catchUpRequest.body, chunkIds: [] } });

      render(<AssistantChatPanel {...baseProps} messages={[emptyRequest]} transcriptChunks={transcriptChunks} />);

      expect(screen.getByText('Catch me up')).toBeInTheDocument();
      expect(screen.queryByText(/The last 60 seconds/)).not.toBeInTheDocument();
      expect(screen.queryByRole('list')).not.toBeInTheDocument();
    });

    it('shows a catch-up summary as the summary card', () => {
      render(<AssistantChatPanel {...baseProps} messages={[catchUpSummary]} />);

      expect(screen.getByTestId('catch-up-summary-message')).toHaveTextContent(
        'The speaker argued that phone records get less protection.',
      );
      expect(screen.queryByTestId('assistant-message')).not.toBeInTheDocument();
    });

    it("shows a refusal as the assistant's reply", () => {
      render(<AssistantChatPanel {...baseProps} onCatchUp={jest.fn()} messages={[makeRefusal('r-1', 'rateLimited')]} />);

      expect(screen.getByTestId('assistant-message')).toHaveTextContent('Refused because rateLimited.');
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    });

    it('resends the failed request when Try again is pressed', async () => {
      const onCatchUp = jest.fn();
      render(
        <AssistantChatPanel
          {...baseProps}
          onCatchUp={onCatchUp}
          messages={[catchUpRequest, makeRefusal('r-1', 'unpackFailed')]}
        />,
      );

      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

      expect(onCatchUp).toHaveBeenCalledWith(catchUpRequest.body);
    });

    it('resends the request the refusal answers, even when a newer request came between them', async () => {
      const onCatchUp = jest.fn();
      const newerRequest = makeMessage({
        ...catchUpRequest,
        id: 'request-2',
        body: { ...catchUpRequest.body, chunkIds: ['chunk-2'] },
      });
      render(
        <AssistantChatPanel
          {...baseProps}
          onCatchUp={onCatchUp}
          messages={[catchUpRequest, newerRequest, makeRefusal('r-1', 'unpackFailed')]}
        />,
      );

      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

      expect(onCatchUp).toHaveBeenCalledWith(catchUpRequest.body);
    });

    it('asks for a fresh catch-up when the failed request is not loaded', async () => {
      const onCatchUp = jest.fn();
      render(<AssistantChatPanel {...baseProps} onCatchUp={onCatchUp} messages={[makeRefusal('r-1', 'unpackFailed')]} />);

      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

      expect(onCatchUp).toHaveBeenCalledWith();
    });

    describe('when the failed request was typed rather than sent by the button', () => {
      const typedRequest = makeMessage({
        id: 'request-1',
        pseudonym: 'test-user',
        pseudonymId: 'tu-1',
        fromAgent: false,
        bodyType: 'text',
        createdAt: localTime(10, 45, 5),
        body: 'what did I just miss?',
      });

      it('catches up on the minute before the participant asked, not the minute before Try again', async () => {
        const onCatchUp = jest.fn();
        const saidAfterAsking = makeMessage({ id: 'chunk-3', body: 'Later remarks.', createdAt: localTime(10, 46, 30) });
        render(
          <AssistantChatPanel
            {...baseProps}
            onCatchUp={onCatchUp}
            transcriptChunks={[...transcriptChunks, saidAfterAsking]}
            messages={[typedRequest, makeRefusal('r-1', 'unpackFailed')]}
          />,
        );

        await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

        expect(onCatchUp).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'unpack_request', mode: 'lastMinute', chunkIds: ['chunk-2'] }),
        );
      });

      it('asks for a fresh catch-up when the typed request has no time', async () => {
        const onCatchUp = jest.fn();
        render(
          <AssistantChatPanel
            {...baseProps}
            onCatchUp={onCatchUp}
            transcriptChunks={transcriptChunks}
            messages={[makeMessage({ ...typedRequest, createdAt: undefined }), makeRefusal('r-1', 'unpackFailed')]}
          />,
        );

        await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

        expect(onCatchUp).toHaveBeenCalledWith();
      });

      it('does not offer to try again when the page has no transcript to pick passages from', () => {
        render(
          <AssistantChatPanel
            {...baseProps}
            onCatchUp={jest.fn()}
            messages={[typedRequest, makeRefusal('r-1', 'unpackFailed')]}
          />,
        );

        expect(screen.getByTestId('assistant-message')).toHaveTextContent('Refused because unpackFailed.');
        expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
      });
    });

    it('asks for a fresh catch-up when the refusal does not say which request it answers', async () => {
      const onCatchUp = jest.fn();
      const requestWithoutId = makeMessage({ ...catchUpRequest, id: undefined });
      const refusal = makeRefusal('r-1', 'unpackFailed');
      const refusalWithoutRequest = makeMessage({
        ...refusal,
        body: { type: 'catch_up_refused', reason: 'unpackFailed', text: 'Refused because unpackFailed.' },
      });
      render(
        <AssistantChatPanel {...baseProps} onCatchUp={onCatchUp} messages={[requestWithoutId, refusalWithoutRequest]} />,
      );

      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

      expect(onCatchUp).toHaveBeenCalledWith();
    });

    it('moves focus to the message box after Try again, so keyboard users keep their place', async () => {
      render(<AssistantChatPanel {...baseProps} onCatchUp={jest.fn()} messages={[makeRefusal('r-1', 'unpackFailed')]} />);

      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

      expect(screen.getByTestId('message-input')).toHaveAttribute('data-focus-request', '1');
    });

    it('stops offering to try again once a newer message arrives', () => {
      render(
        <AssistantChatPanel
          {...baseProps}
          onCatchUp={jest.fn()}
          messages={[makeRefusal('r-1', 'unpackFailed'), catchUpSummary]}
        />,
      );

      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    });

    it('does not offer to try again after the event ends', () => {
      render(
        <AssistantChatPanel
          {...baseProps}
          inactive={true}
          onCatchUp={jest.fn()}
          messages={[makeRefusal('r-1', 'unpackFailed')]}
        />,
      );

      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    });

    it('does not offer to try again on a refusal with no ID', () => {
      const refusalWithoutId = makeMessage({ ...makeRefusal('r-1', 'unpackFailed'), id: undefined });

      render(<AssistantChatPanel {...baseProps} onCatchUp={jest.fn()} messages={[refusalWithoutId]} />);

      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    });

    it('keeps Try again focusable but inert while the assistant is answering', async () => {
      const onCatchUp = jest.fn();
      render(
        <AssistantChatPanel
          {...baseProps}
          onCatchUp={onCatchUp}
          waitingForResponse={true}
          messages={[makeRefusal('r-1', 'unpackFailed')]}
        />,
      );
      const button = screen.getByRole('button', { name: 'Try again' });

      await userEvent.click(button);

      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(onCatchUp).not.toHaveBeenCalled();
    });
  });
});
