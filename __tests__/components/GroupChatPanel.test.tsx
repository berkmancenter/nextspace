import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GroupChatPanel } from '../../components/GroupChatPanel';
import { useAutoScroll } from '../../hooks/useAutoScroll';

/*
 * Mock useAutoScroll so GroupChatPanel tests focus on what the component
 * passes to the hook, not on scroll mechanics. Scroll behavior itself is
 * covered in __tests__/hooks/useAutoScroll.test.tsx.
 */
jest.mock('../../hooks/useAutoScroll', () => ({
  useAutoScroll: jest.fn().mockReturnValue({
    messagesContainerRef: { current: null },
    messagesEndRef: { current: null },
    scrollToBottom: jest.fn(),
    isAtBottom: true,
  }),
}));

// Mock MessageInput component
jest.mock('../../components/MessageInput', () => ({
  MessageInput: ({ onSendMessage, label, placeholder, phonePlaceholder, catchUp }: any) => (
    <div
      data-testid="message-input"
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
        onKeyPress={(e) => {
          if (e.key === 'Enter' && e.currentTarget.value) {
            onSendMessage(e.currentTarget.value);
            e.currentTarget.value = '';
          }
        }}
      />
    </div>
  ),
}));

// Mock PollMessage component
jest.mock('../../components/messages/PollMessage', () => ({
  PollMessage: ({ body, counts, presentation }: any) => (
    <div data-testid="poll-message" data-presentation={presentation ? 'true' : 'false'}>
      <div data-testid="poll-title">{body.title}</div>
      <div data-testid="poll-counts">{JSON.stringify(counts)}</div>
    </div>
  ),
}));

// Mock MessageFeedback component
jest.mock('../../components/MessageFeedback', () => ({
  MessageFeedback: ({ messageId, initialRating, onPopulateFeedbackText, onSendFeedbackRating }: any) => (
    <div data-testid="message-feedback" data-message-id={messageId} data-initial-rating={initialRating}>
      <button data-testid={`rating-button-${messageId}`} onClick={() => onSendFeedbackRating?.(messageId, 3)}>
        Rate
      </button>
      <button
        data-testid={`say-more-button-${messageId}`}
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

describe('GroupChatPanel', () => {
  const mockOnSendMessage = jest.fn();

  const baseProps = {
    messages: [],
    pseudonym: 'test-user',
    eventName: 'Tech Summit',
    onSendMessage: mockOnSendMessage,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders without messages', () => {
    render(<GroupChatPanel {...baseProps} />);

    expect(screen.getByTestId('message-input')).toBeInTheDocument();
  });

  describe('Catch me up', () => {
    it('offers Catch me up beside the message box when the page passes it', async () => {
      const onCatchUp = jest.fn();
      render(<GroupChatPanel {...baseProps} catchUp={{ onCatchUp, sent: false }} />);

      await userEvent.click(screen.getByRole('button', { name: 'Catch me up' }));

      expect(screen.getByTestId('message-input')).toContainElement(screen.getByRole('button', { name: 'Catch me up' }));
      expect(onCatchUp).toHaveBeenCalledTimes(1);
    });

    it('leaves Catch me up out when the page does not pass it', () => {
      render(<GroupChatPanel {...baseProps} />);

      expect(screen.queryByRole('button', { name: 'Catch me up' })).not.toBeInTheDocument();
    });
  });

  it('names the box with the words its placeholder starts with, and asks people to ask the bot out loud', () => {
    render(<GroupChatPanel {...baseProps} botName="Ada" />);

    const box = screen.getByTestId('message-input');
    expect(box).toHaveAttribute('data-label', 'Message all');
    expect(box).toHaveAttribute('data-placeholder', 'Message all, or @Ada to ask out loud');
    expect(box).toHaveAttribute('data-phone-placeholder', 'Message all');
  });

  it('renders messages with sender name', () => {
    const messages = [
      {
        id: '1',
        pseudonym: 'Alice',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Hello everyone' },
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'alice-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    render(<GroupChatPanel {...baseProps} messages={messages} />);

    expect(screen.getByText('Hello everyone')).toBeInTheDocument();
    expect(screen.getByText('Alice')).toBeInTheDocument();
  });

  it("shows '(You)' label for current user", () => {
    const messages = [
      {
        id: '1',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'My message' },
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'test-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    render(<GroupChatPanel {...baseProps} messages={messages} />);

    expect(screen.getByText('My message')).toBeInTheDocument();
    expect(screen.getByText('(You)')).toBeInTheDocument();
  });

  it('does not show loading indicator in chat mode', () => {
    const messages = [
      {
        id: '1',
        pseudonym: 'test-user',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Hello' },
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'test-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    const { container } = render(<GroupChatPanel {...baseProps} messages={messages} />);

    // Should NOT show animated SVG loading indicator in chat mode
    const loadingIndicator = container.querySelector('.animate-bounce');
    expect(loadingIndicator).not.toBeInTheDocument();
  });

  it('highlights single-word @mentions in messages', () => {
    // Both sender ("Alice") and mentioned user ("Bob") must be known contributors.
    // Contributors are derived from message senders, so include a message from Bob.
    const messages = [
      {
        id: '1',
        pseudonym: 'Alice',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Hey @Bob, how are you?' },
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'alice-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
      {
        id: '2',
        pseudonym: 'Bob',
        createdAt: '2025-10-17T12:01:00Z',
        body: { text: 'Hi Alice!' },
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'bob-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    const { container } = render(<GroupChatPanel {...baseProps} messages={messages} />);

    // Check that mention has styling with font-semibold class
    const mentionSpans = container.querySelectorAll('.font-semibold');
    const bobMention = Array.from(mentionSpans).find((el) => el.textContent?.includes('@Bob'));
    expect(bobMention).toBeInTheDocument();
    expect(bobMention?.textContent).toContain('@Bob');
  });

  it('highlights multi-word @mentions using the contributors list', () => {
    // "Bob Smith" is a known contributor — the mention should stop exactly at
    // the end of the handle and not consume the following words.
    const messages = [
      {
        id: '1',
        pseudonym: 'Bob Smith',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Hey @Bob Smith, how are you?' },
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'bob-smith-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    const { container } = render(<GroupChatPanel {...baseProps} messages={messages} />);

    const mentionSpan = container.querySelector('.font-semibold');
    expect(mentionSpan).toBeInTheDocument();
    // Should be exactly "@Bob Smith" — the comma and following text are NOT included
    expect(mentionSpan?.textContent).toBe('@Bob Smith');
  });

  it('does not over-capture words following the handle', () => {
    // Without the contributors list the greedy regex would capture
    // "@Bob Smith please respond". With contributors it should stop at "@Bob Smith".
    const messages = [
      {
        id: '1',
        pseudonym: 'Bob Smith',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: '@Bob Smith please respond' },
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'bob-smith-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    const { container } = render(<GroupChatPanel {...baseProps} messages={messages} />);

    const mentionSpan = container.querySelector('.font-semibold');
    expect(mentionSpan).toBeInTheDocument();
    expect(mentionSpan?.textContent).toBe('@Bob Smith');
    // The remaining text should NOT be highlighted
    const nonMentionText = container.querySelector('.font-semibold + *');
    expect(container.textContent).toContain('please respond');
  });

  it('highlights three-word @mentions from the contributors list', () => {
    const messages = [
      {
        id: '1',
        pseudonym: 'Charlie Brown Jr',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Hello @Charlie Brown Jr please respond' },
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'charlie-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    const { container } = render(<GroupChatPanel {...baseProps} messages={messages} />);

    const mentionSpan = container.querySelector('.font-semibold');
    expect(mentionSpan).toBeInTheDocument();
    expect(mentionSpan?.textContent).toBe('@Charlie Brown Jr');
    expect(container.textContent).toContain('please respond');
  });

  it('calls onSendMessage when user sends a message', async () => {
    const user = userEvent.setup();

    render(<GroupChatPanel {...baseProps} />);

    const input = screen.getByTestId('message-input-field');

    await user.type(input, 'Test message');
    await user.keyboard('{Enter}');

    expect(mockOnSendMessage).toHaveBeenCalledWith('Test message');
  });

  it('passes messages to useAutoScroll when messages arrive', () => {
    const newMessages = [
      {
        id: '1',
        pseudonym: 'Alice',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'New message' },
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'alice-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    render(<GroupChatPanel {...baseProps} messages={newMessages} />);

    expect(useAutoScroll).toHaveBeenCalledWith(newMessages);
  });

  it('parses message body correctly for string input', () => {
    const messages = [
      {
        id: '1',
        pseudonym: 'Alice',
        createdAt: '2025-10-17T12:00:00Z',
        body: 'Simple string message',
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'alice-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    render(<GroupChatPanel {...baseProps} messages={messages} />);

    expect(screen.getByText('Simple string message')).toBeInTheDocument();
  });

  it('parses message body correctly for object input', () => {
    const messages = [
      {
        id: '1',
        pseudonym: 'Alice',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Object message', someField: 'value' },
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'alice-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    render(<GroupChatPanel {...baseProps} messages={messages} />);

    expect(screen.getByText('Object message')).toBeInTheDocument();
  });

  it("normalizes 'Engagement Agent' to 'Berkie'", () => {
    const messages = [
      {
        id: '1',
        pseudonym: 'Engagement Agent',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Hello' },
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'em-plus-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    render(<GroupChatPanel {...baseProps} messages={messages} />);

    expect(screen.getByText('Berkie')).toBeInTheDocument();
    expect(screen.queryByText('Enagement Agent')).not.toBeInTheDocument();
  });

  it('applies assistant avatar and background color to Event Assistant messages', () => {
    const messages = [
      {
        id: '1',
        pseudonym: 'Event Assistant',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Hello from Event Assistant' },
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    const { container } = render(<GroupChatPanel {...baseProps} messages={messages} />);

    // The avatar's color comes from a theme token (see avatarUtils.test.ts); jsdom can't resolve it
    const avatar = container.querySelector('.rounded-full');
    expect(avatar).toBeInTheDocument();

    const messageBubble = container.querySelector('.rounded-2xl');
    expect(messageBubble).toBeInTheDocument();
  });

  it('applies assistant avatar and background color to Event Mediator messages', () => {
    const messages = [
      {
        id: '1',
        pseudonym: 'Event Mediator',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Hello from Event Mediator' },
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'em-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      },
    ];

    const { container } = render(<GroupChatPanel {...baseProps} messages={messages} />);

    // The avatar's color comes from a theme token (see avatarUtils.test.ts); jsdom can't resolve it
    const avatar = container.querySelector('.rounded-full');
    expect(avatar).toBeInTheDocument();

    const messageBubble = container.querySelector('.rounded-2xl');
    expect(messageBubble).toBeInTheDocument();
  });

  describe('Admin moderation', () => {
    const chatMessage = {
      id: 'm1',
      pseudonym: 'Alice',
      owner: 'owner-1',
      createdAt: '2025-10-17T12:00:00Z',
      body: { text: 'Hello everyone' },
      channels: ['chat'],
      conversation: 'conv-1',
      fromAgent: false,
    } as any;
    const reply = { ...chatMessage, id: 'm2', parentMessage: 'm1', body: { text: 'A reply' } } as any;
    const moderation = {
      onToggleHidden: jest.fn(),
      onToggleHideAuthor: jest.fn(),
      isAuthorHidden: jest.fn(() => false),
    };

    it('draws hide controls for an admin', () => {
      render(<GroupChatPanel {...baseProps} messages={[chatMessage]} isAdmin moderation={moderation} />);
      expect(screen.getByRole('button', { name: 'Hide' })).toBeInTheDocument();
    });

    it('draws no controls when the reader is not an admin, even if given moderation', () => {
      render(<GroupChatPanel {...baseProps} messages={[chatMessage]} moderation={moderation} />);
      expect(screen.queryByRole('button', { name: 'Hide' })).not.toBeInTheDocument();
    });

    it('draws no hide controls in the presentation view, even for an admin', () => {
      render(<GroupChatPanel {...baseProps} messages={[chatMessage]} isAdmin moderation={moderation} presentation />);
      expect(screen.getByText('Hello everyone')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Hide' })).not.toBeInTheDocument();
    });

    it('omits hidden messages and hidden replies from the presentation view, even for an admin', () => {
      const hiddenMsg = { ...chatMessage, id: 'h1', hidden: true, body: { text: 'Secret words' } };
      const hiddenReply = { ...reply, id: 'h2', parentMessage: 'm1', hidden: true, body: { text: 'Secret reply' } };
      const { rerender } = render(
        <GroupChatPanel
          {...baseProps}
          messages={[chatMessage, hiddenMsg, hiddenReply]}
          isAdmin
          moderation={moderation}
          presentation
        />,
      );
      expect(screen.getByText('Hello everyone')).toBeInTheDocument();
      expect(screen.queryByText('Secret words')).not.toBeInTheDocument();
      expect(screen.queryByText('Secret reply')).not.toBeInTheDocument();
      // The admin's own (non-presentation) view still shows them.
      rerender(<GroupChatPanel {...baseProps} messages={[chatMessage, hiddenMsg]} isAdmin moderation={moderation} />);
      expect(screen.getByText('Secret words')).toBeInTheDocument();
    });

    it('draws no controls without moderation', () => {
      render(<GroupChatPanel {...baseProps} messages={[chatMessage]} isAdmin />);
      expect(screen.queryByRole('button', { name: 'Hide' })).not.toBeInTheDocument();
    });

    it('draws the controls on replies in the open thread panel', async () => {
      render(<GroupChatPanel {...baseProps} messages={[chatMessage, reply]} isAdmin moderation={moderation} />);
      // The reply button appears on hover; enter every ancestor since mouseenter does not bubble.
      for (let el = screen.getByText('Hello everyone').parentElement; el; el = el.parentElement) fireEvent.mouseEnter(el);
      fireEvent.click(await screen.findByRole('button', { name: 'Reply to Alice' }));
      const panel = within(screen.getByTestId('thread-message-list'));
      expect(panel.getAllByRole('button', { name: 'Hide' }).length).toBeGreaterThan(0);
    });

    describe('when the parent of the open thread is hidden', () => {
      const openThread = async () => {
        for (let el = screen.getByText('Hello everyone').parentElement; el; el = el.parentElement) fireEvent.mouseEnter(el);
        fireEvent.click(await screen.findByRole('button', { name: 'Reply to Alice' }));
        expect(screen.getByTestId('thread-message-list')).toBeInTheDocument();
      };
      const splitLayout = (container: HTMLElement) => container.querySelector('.md\\:w-1\\/2');

      it('closes the thread when the parent leaves the list', async () => {
        const { container, rerender } = render(<GroupChatPanel {...baseProps} messages={[chatMessage, reply]} />);
        await openThread();
        expect(splitLayout(container)).not.toBeNull();

        rerender(<GroupChatPanel {...baseProps} messages={[]} />);
        expect(screen.queryByTestId('thread-message-list')).not.toBeInTheDocument();
        expect(splitLayout(container)).toBeNull();

        // The message coming back (unhidden) does not reopen the thread by itself.
        rerender(<GroupChatPanel {...baseProps} messages={[chatMessage, reply]} />);
        expect(screen.queryByTestId('thread-message-list')).not.toBeInTheDocument();
      });

      it('keeps the thread open for the author, who still has their own hidden parent', async () => {
        const { rerender } = render(<GroupChatPanel {...baseProps} messages={[chatMessage, reply]} />);
        await openThread();
        rerender(<GroupChatPanel {...baseProps} messages={[{ ...chatMessage, hidden: true }, reply]} />);
        expect(screen.getByTestId('thread-message-list')).toBeInTheDocument();
      });

      it('keeps the thread open for an admin, who still has the parent', async () => {
        const { rerender } = render(
          <GroupChatPanel {...baseProps} messages={[chatMessage, reply]} isAdmin moderation={moderation} />,
        );
        await openThread();
        rerender(
          <GroupChatPanel
            {...baseProps}
            messages={[{ ...chatMessage, hidden: true }, reply]}
            isAdmin
            moderation={moderation}
          />,
        );
        expect(screen.getByTestId('thread-message-list')).toBeInTheDocument();
      });
    });
  });

  describe('Visual message handling (media)', () => {
    it('renders single image in message body', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: {
            text: 'Check out this image',
            media: [
              {
                type: 'image',
                data: 'base64imagedata',
                mimeType: 'image/png',
              },
            ],
          },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<GroupChatPanel {...baseProps} messages={messages} />);

      expect(screen.getByText('Check out this image')).toBeInTheDocument();
      const image = screen.getByAltText('Uploaded image');
      expect(image).toHaveAttribute('src', 'data:image/png;base64,base64imagedata');
    });

    it('renders multiple images in message body', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: {
            text: 'Multiple images',
            media: [
              {
                type: 'image',
                data: 'image1data',
                mimeType: 'image/png',
              },
              {
                type: 'image',
                data: 'image2data',
                mimeType: 'image/jpeg',
              },
              {
                type: 'image',
                data: 'image3data',
                mimeType: 'image/gif',
              },
            ],
          },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<GroupChatPanel {...baseProps} messages={messages} />);

      const images = screen.getAllByAltText('Uploaded image');
      expect(images).toHaveLength(3);
      expect(images[0]).toHaveAttribute('src', 'data:image/png;base64,image1data');
      expect(images[1]).toHaveAttribute('src', 'data:image/jpeg;base64,image2data');
      expect(images[2]).toHaveAttribute('src', 'data:image/gif;base64,image3data');
    });

    it('applies correct styling to media images', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: {
            text: 'Styled image',
            media: [
              {
                type: 'image',
                data: 'styledimage',
                mimeType: 'image/png',
              },
            ],
          },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<GroupChatPanel {...baseProps} messages={messages} />);

      const image = screen.getByAltText('Uploaded image');
      expect(image).toHaveStyle({
        maxWidth: '100%',
        height: 'auto',
        borderRadius: '8px',
      });
    });

    it('does not render media when media array is empty', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: {
            text: 'No media here',
            media: [],
          },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<GroupChatPanel {...baseProps} messages={messages} />);

      expect(screen.getByText('No media here')).toBeInTheDocument();
      expect(screen.queryByAltText('Uploaded image')).not.toBeInTheDocument();
    });

    it('does not render media when media is not an array', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: {
            text: 'Invalid media',
            media: 'not-an-array',
          },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<GroupChatPanel {...baseProps} messages={messages} />);

      expect(screen.getByText('Invalid media')).toBeInTheDocument();
      expect(screen.queryByAltText('Uploaded image')).not.toBeInTheDocument();
    });

    it('only renders image type media, ignoring audio and video', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: {
            text: 'Mixed media',
            media: [
              {
                type: 'image',
                data: 'imagedata',
                mimeType: 'image/png',
              },
              {
                type: 'audio',
                data: 'audiodata',
                mimeType: 'audio/mp3',
              },
              {
                type: 'video',
                data: 'videodata',
                mimeType: 'video/mp4',
              },
            ],
          },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<GroupChatPanel {...baseProps} messages={messages} />);

      // Only the image should be rendered
      const images = screen.getAllByAltText('Uploaded image');
      expect(images).toHaveLength(1);
      expect(images[0]).toHaveAttribute('src', 'data:image/png;base64,imagedata');
    });

    it('renders assistant message with media', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: {
            text: "Here's the visualization",
            media: [
              {
                type: 'image',
                data: 'visualization',
                mimeType: 'image/png',
              },
            ],
          },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<GroupChatPanel {...baseProps} messages={messages} />);

      expect(screen.getByText("Here's the visualization")).toBeInTheDocument();
      expect(screen.getByAltText('Visual response')).toBeInTheDocument();
    });

    it('renders multiple messages with different media', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: {
            text: 'First image',
            media: [
              {
                type: 'image',
                data: 'image1',
                mimeType: 'image/png',
              },
            ],
          },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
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
            text: 'Second image',
            media: [
              {
                type: 'image',
                data: 'image2',
                mimeType: 'image/jpeg',
              },
            ],
          },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<GroupChatPanel {...baseProps} messages={messages} />);

      expect(screen.getByText('First image')).toBeInTheDocument();
      expect(screen.getByText('Second image')).toBeInTheDocument();

      // Alice's user message has "Uploaded image" alt text
      expect(screen.getByAltText('Uploaded image')).toBeInTheDocument();
      // Event Assistant's message has "Visual response" alt text
      expect(screen.getByAltText('Visual response')).toBeInTheDocument();
    });

    it('renders message without media alongside messages with media', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'Just text' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: '2',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:01:00Z',
          body: {
            text: 'Text with image',
            media: [
              {
                type: 'image',
                data: 'imagedata',
                mimeType: 'image/png',
              },
            ],
          },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<GroupChatPanel {...baseProps} messages={messages} />);

      expect(screen.getByText('Just text')).toBeInTheDocument();
      expect(screen.getByText('Text with image')).toBeInTheDocument();

      const images = screen.getAllByAltText('Uploaded image');
      expect(images).toHaveLength(1);
    });

    it('handles different image MIME types correctly', () => {
      const mimeTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'];

      mimeTypes.forEach((mimeType, index) => {
        const messages = [
          {
            id: `${index}`,
            pseudonym: 'Alice',
            createdAt: '2025-10-17T12:00:00Z',
            body: {
              text: `Image ${index}`,
              media: [
                {
                  type: 'image',
                  data: 'testdata',
                  mimeType,
                },
              ],
            },
            channels: ['chat'],
            conversation: 'conv-1',
            pseudonymId: 'alice-1',
            fromAgent: false,
            pause: false,
            visible: true,
            upVotes: [],
            downVotes: [],
          },
        ];

        const { unmount } = render(<GroupChatPanel {...baseProps} messages={messages} />);

        const image = screen.getByAltText('Uploaded image');
        expect(image).toHaveAttribute('src', `data:${mimeType};base64,testdata`);

        unmount();
      });
    });

    it('handles messages with very long base64 data', () => {
      const longBase64 = 'a'.repeat(10000);
      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: {
            text: 'Large image',
            media: [
              {
                type: 'image',
                data: longBase64,
                mimeType: 'image/png',
              },
            ],
          },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<GroupChatPanel {...baseProps} messages={messages} />);

      const image = screen.getByAltText('Uploaded image');
      expect(image).toHaveAttribute('src', `data:image/png;base64,${longBase64}`);
    });

    it('handles malformed media objects gracefully', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: {
            text: 'Malformed media',
            media: [
              {
                type: 'image',
                // Missing data and mimeType
              },
            ],
          },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const { container } = render(<GroupChatPanel {...baseProps} messages={messages} />);

      expect(screen.getByText('Malformed media')).toBeInTheDocument();
      // Should not crash
      expect(container).toBeInTheDocument();
    });
  });

  describe('Timestamp display', () => {
    it('shows timestamp for the first message', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'First message' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const { container } = render(<GroupChatPanel {...baseProps} messages={messages} />);

      // Check timestamp is displayed
      const timestamps = container.querySelectorAll('.text-gray-400');
      expect(timestamps.length).toBe(1);
    });

    it('hides the timestamp on a message less than 5 minutes after the last one shown', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'First message' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: '2',
          pseudonym: 'Bob',
          createdAt: '2025-10-17T12:01:00Z',
          body: { text: 'Second message' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'bob-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const { container } = render(<GroupChatPanel {...baseProps} messages={messages} />);

      const timestamps = container.querySelectorAll('.text-gray-400');
      expect(timestamps.length).toBe(1);
    });

    it('shows the timestamp on a message 5 minutes after the last one shown', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:59:00Z',
          body: { text: 'First message' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: '2',
          pseudonym: 'Bob',
          createdAt: '2025-10-17T13:04:00Z',
          body: { text: 'Second message' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'bob-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const { container } = render(<GroupChatPanel {...baseProps} messages={messages} />);

      const timestamps = container.querySelectorAll('.text-gray-400');
      expect(timestamps.length).toBe(2);
    });

    it('does not show timestamp when messages are in the same minute', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'First message' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: '2',
          pseudonym: 'Bob',
          createdAt: '2025-10-17T12:00:30Z',
          body: { text: 'Second message' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'bob-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const { container } = render(<GroupChatPanel {...baseProps} messages={messages} />);

      // Should only show one timestamp (for the first message)
      const timestamps = container.querySelectorAll('.text-gray-400');
      expect(timestamps.length).toBe(1);
    });

    it('shows timestamp for Event Assistant messages once 5 minutes have passed', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'First message' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: '2',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:05:00Z',
          body: { text: 'Assistant response' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const { container } = render(<GroupChatPanel {...baseProps} messages={messages} />);

      const timestamps = container.querySelectorAll('.text-gray-400');
      expect(timestamps.length).toBe(2);
    });
  });

  describe('Feedback Configuration in Group Chat', () => {
    it('renders feedback UI for agent messages in eligibleMessageIds', () => {
      const mockEnterControlledMode = jest.fn();
      const mockSendRating = jest.fn();

      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'User message' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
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
          body: { text: 'Agent message 1' },
          channels: ['chat'],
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
          body: { text: 'Agent message 2' },
          channels: ['chat'],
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
        eligibleMessageIds: new Set(['2']), // Only message 2 eligible
        messageRatings: new Map(),
        onPopulateFeedbackText: mockEnterControlledMode,
        onSendRating: mockSendRating,
      };

      render(<GroupChatPanel {...baseProps} messages={messages} feedbackConfig={feedbackConfig} />);

      // Should have 1 feedback element (for message 2 only)
      const feedbackElements = screen.queryAllByTestId('message-feedback');
      expect(feedbackElements).toHaveLength(1);
      expect(feedbackElements[0]).toHaveAttribute('data-message-id', '2');
    });

    it('does not render feedback UI when feedbackConfig is not provided', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'Agent message' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<GroupChatPanel {...baseProps} messages={messages} />);

      // Should not have any feedback elements
      expect(screen.queryByTestId('message-feedback')).not.toBeInTheDocument();
    });

    it('does not render feedback for user messages even with feedbackConfig', () => {
      const mockEnterControlledMode = jest.fn();
      const mockSendRating = jest.fn();

      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'User message' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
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
        onSendRating: mockSendRating,
      };

      render(<GroupChatPanel {...baseProps} messages={messages} feedbackConfig={feedbackConfig} />);

      // Should not have feedback for user messages
      expect(screen.queryByTestId('message-feedback')).not.toBeInTheDocument();
    });

    it('renders feedback for multiple eligible agent messages', () => {
      const mockEnterControlledMode = jest.fn();
      const mockSendRating = jest.fn();

      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'Agent message 1' },
          channels: ['chat'],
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
          body: { text: 'Agent message 2' },
          channels: ['chat'],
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
          body: { text: 'Agent message 3' },
          channels: ['chat'],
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
        eligibleMessageIds: new Set(['1', '3']), // Messages 1 and 3 eligible
        messageRatings: new Map(),
        onPopulateFeedbackText: mockEnterControlledMode,
        onSendRating: mockSendRating,
      };

      render(<GroupChatPanel {...baseProps} messages={messages} feedbackConfig={feedbackConfig} />);

      const feedbackElements = screen.queryAllByTestId('message-feedback');

      // Should have 2 feedback elements
      expect(feedbackElements).toHaveLength(2);
      expect(feedbackElements[0]).toHaveAttribute('data-message-id', '1');
      expect(feedbackElements[1]).toHaveAttribute('data-message-id', '3');
    });

    it('handles empty eligibleMessageIds set', () => {
      const mockEnterControlledMode = jest.fn();
      const mockSendRating = jest.fn();

      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'Agent message' },
          channels: ['chat'],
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
        onSendRating: mockSendRating,
      };

      render(<GroupChatPanel {...baseProps} messages={messages} feedbackConfig={feedbackConfig} />);

      // Should not have any feedback elements
      expect(screen.queryByTestId('message-feedback')).not.toBeInTheDocument();
    });

    it('excludes feedback for intro type messages in chat', () => {
      const mockEnterControlledMode = jest.fn();
      const mockSendRating = jest.fn();

      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'Welcome message', type: 'intro' },
          channels: ['chat'],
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
          body: { text: 'Regular message' },
          channels: ['chat'],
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
        eligibleMessageIds: new Set(['2']), // Message 1 excluded by type
        messageRatings: new Map(),
        onPopulateFeedbackText: mockEnterControlledMode,
        onSendRating: mockSendRating,
      };

      render(<GroupChatPanel {...baseProps} messages={messages} feedbackConfig={feedbackConfig} />);

      const feedbackElements = screen.queryAllByTestId('message-feedback');

      // Should only have 1 feedback element (for message 2)
      expect(feedbackElements).toHaveLength(1);
      expect(feedbackElements[0]).toHaveAttribute('data-message-id', '2');
    });

    it('passes initial rating from messageRatings to MessageFeedback', () => {
      const mockEnterControlledMode = jest.fn();
      const mockSendRating = jest.fn();

      const messages = [
        {
          id: '1',
          pseudonym: 'Event Assistant',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'Agent message' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'ea-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const messageRatings = new Map([['1', 'WOW!']]);
      const feedbackConfig = {
        eligibleMessageIds: new Set(['1']),
        messageRatings,
        onPopulateFeedbackText: mockEnterControlledMode,
        onSendRating: mockSendRating,
      };

      render(<GroupChatPanel {...baseProps} messages={messages} feedbackConfig={feedbackConfig} />);

      // MessageFeedback mock should be rendered
      const feedbackElement = screen.getByTestId('message-feedback');
      expect(feedbackElement).toBeInTheDocument();
    });

    it('synchronizes feedback ratings across parent message and thread panel', () => {
      const mockEnterControlledMode = jest.fn();
      const mockSendRating = jest.fn();

      const parentMessage = {
        id: 'parent-1',
        pseudonym: 'Event Assistant',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Parent agent message' },
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      const messages = [parentMessage];

      // Parent message has been rated
      const messageRatings = new Map([['parent-1', 'OK']]);
      const feedbackConfig = {
        eligibleMessageIds: new Set(['parent-1']),
        messageRatings,
        onPopulateFeedbackText: mockEnterControlledMode,
        onSendRating: mockSendRating,
      };

      render(<GroupChatPanel {...baseProps} messages={messages} feedbackConfig={feedbackConfig} />);

      // Check that MessageFeedback receives the initialRating
      const feedbackElements = screen.getAllByTestId('message-feedback');
      expect(feedbackElements[0]).toHaveAttribute('data-initial-rating', 'OK');
    });

    it('synchronizes feedback ratings for reply messages in thread preview', () => {
      const mockEnterControlledMode = jest.fn();
      const mockSendRating = jest.fn();

      const parentMessage = {
        id: 'parent-1',
        pseudonym: 'Alice',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'User question' },
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'alice-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      const replyMessage = {
        id: 'reply-1',
        pseudonym: 'Event Assistant',
        parentMessage: 'parent-1',
        createdAt: '2025-10-17T12:01:00Z',
        body: { text: 'Agent reply' },
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'ea-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      const messages = [parentMessage, replyMessage];

      // Reply has been rated
      const messageRatings = new Map([['reply-1', 'Meh']]);
      const feedbackConfig = {
        eligibleMessageIds: new Set(['reply-1']),
        messageRatings,
        onPopulateFeedbackText: mockEnterControlledMode,
        onSendRating: mockSendRating,
      };

      render(<GroupChatPanel {...baseProps} messages={messages} feedbackConfig={feedbackConfig} />);

      // Check that the reply preview's MessageFeedback receives the initialRating
      const feedbackElements = screen.getAllByTestId('message-feedback');
      expect(feedbackElements[0]).toHaveAttribute('data-initial-rating', 'Meh');
    });
  });

  describe('Thread organization and reply count logic', () => {
    it('correctly separates parent messages from replies', () => {
      const messages = [
        {
          id: 'parent-1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'Parent message' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: 'reply-1',
          pseudonym: 'Bob',
          createdAt: '2025-10-17T12:01:00Z',
          body: { text: 'Reply to parent' },
          parentMessage: 'parent-1',
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'bob-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<GroupChatPanel {...baseProps} messages={messages} />);

      // Parent message should be visible
      expect(screen.getByText('Parent message')).toBeInTheDocument();

      // Reply should be shown as a preview under the parent
      expect(screen.getByText('Reply to parent')).toBeInTheDocument();
    });

    it('builds threadMap correctly with multiple replies to same parent', () => {
      const messages = [
        {
          id: 'parent-1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'Question' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: 'reply-1',
          pseudonym: 'Bob',
          createdAt: '2025-10-17T12:01:00Z',
          body: { text: 'First reply' },
          parentMessage: 'parent-1',
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'bob-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: 'reply-2',
          pseudonym: 'Charlie',
          createdAt: '2025-10-17T12:02:00Z',
          body: { text: 'Second reply' },
          parentMessage: 'parent-1',
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'charlie-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<GroupChatPanel {...baseProps} messages={messages} />);

      // First reply should be shown in preview
      expect(screen.getByText('First reply')).toBeInTheDocument();

      // Should show "+1 more reply" indicator
      expect(screen.getByText('+ 1 more reply')).toBeInTheDocument();
    });

    it('sorts replies by createdAt timestamp in threadMap', () => {
      const messages = [
        {
          id: 'parent-1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'Question' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        // Add replies in non-chronological order
        {
          id: 'reply-3',
          pseudonym: 'David',
          createdAt: '2025-10-17T12:03:00Z',
          body: { text: 'Third reply' },
          parentMessage: 'parent-1',
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'david-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: 'reply-1',
          pseudonym: 'Bob',
          createdAt: '2025-10-17T12:01:00Z',
          body: { text: 'First reply' },
          parentMessage: 'parent-1',
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'bob-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: 'reply-2',
          pseudonym: 'Charlie',
          createdAt: '2025-10-17T12:02:00Z',
          body: { text: 'Second reply' },
          parentMessage: 'parent-1',
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'charlie-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<GroupChatPanel {...baseProps} messages={messages} />);

      // The first reply (chronologically) should be shown in the preview
      expect(screen.getByText('First reply')).toBeInTheDocument();

      // Should show "+2 more replies" since there are 3 total replies
      expect(screen.getByText('+ 2 more replies')).toBeInTheDocument();
    });

    it('handles multiple parent messages with their own replies', () => {
      const messages = [
        {
          id: 'parent-1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'First question' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: 'parent-2',
          pseudonym: 'Bob',
          createdAt: '2025-10-17T12:01:00Z',
          body: { text: 'Second question' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'bob-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: 'reply-1-1',
          pseudonym: 'Charlie',
          createdAt: '2025-10-17T12:02:00Z',
          body: { text: 'Reply to first' },
          parentMessage: 'parent-1',
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'charlie-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: 'reply-2-1',
          pseudonym: 'David',
          createdAt: '2025-10-17T12:03:00Z',
          body: { text: 'Reply to second' },
          parentMessage: 'parent-2',
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'david-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<GroupChatPanel {...baseProps} messages={messages} />);

      // Both parent messages should be visible
      expect(screen.getByText('First question')).toBeInTheDocument();
      expect(screen.getByText('Second question')).toBeInTheDocument();

      // Each reply should be under its respective parent
      expect(screen.getByText('Reply to first')).toBeInTheDocument();
      expect(screen.getByText('Reply to second')).toBeInTheDocument();
    });

    it('passes messagesWithUnreadReplies to ThreadedMessage components', () => {
      const messages = [
        {
          id: 'parent-1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'Parent with unread replies' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: 'parent-2',
          pseudonym: 'Bob',
          createdAt: '2025-10-17T12:01:00Z',
          body: { text: 'Parent without unread replies' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'bob-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const messagesWithUnreadReplies = new Set(['parent-1']);

      const { container } = render(
        <GroupChatPanel
          {...baseProps}
          messages={messages}
          messagesWithUnreadReplies={messagesWithUnreadReplies}
          onMarkAsRead={jest.fn()}
        />,
      );

      // Both messages should be rendered
      expect(screen.getByText('Parent with unread replies')).toBeInTheDocument();
      expect(screen.getByText('Parent without unread replies')).toBeInTheDocument();
    });
  });

  describe('Voice reply banner', () => {
    const agentMessage = (body: Record<string, unknown>) => ({
      id: '1',
      pseudonym: 'Event Assistant',
      createdAt: '2025-10-17T12:00:00Z',
      body,
      channels: ['chat'],
      conversation: 'conv-1',
      pseudonymId: 'ea-1',
      fromAgent: true,
      pause: false,
      visible: true,
      upVotes: [],
      downVotes: [],
    });

    it('shows voice banner with 🔊 prefix for bot message with source=voice', () => {
      render(
        <GroupChatPanel
          {...baseProps}
          messages={[
            agentMessage({
              text: 'Here is my answer',
              source: 'voice',
              sourceMessage: 'What is the agenda?',
            }),
          ]}
        />,
      );

      expect(screen.getByText(/In reply to:/)).toBeInTheDocument();
      expect(screen.getByText(/🔊/)).toBeInTheDocument();
      expect(screen.getByText(/What is the agenda\?/)).toBeInTheDocument();
    });

    it('does not show banner when source is not voice', () => {
      render(<GroupChatPanel {...baseProps} messages={[agentMessage({ text: 'Just a normal response' })]} />);

      expect(screen.queryByText(/In reply to:/)).not.toBeInTheDocument();
    });

    it('does not show banner when sourceMessage is missing', () => {
      render(<GroupChatPanel {...baseProps} messages={[agentMessage({ text: 'Answer', source: 'voice' })]} />);

      expect(screen.queryByText(/In reply to:/)).not.toBeInTheDocument();
    });

    it('truncates sourceMessage longer than 60 characters', () => {
      const longQuestion = 'a'.repeat(80);
      render(
        <GroupChatPanel
          {...baseProps}
          messages={[
            agentMessage({
              text: 'Answer',
              source: 'voice',
              sourceMessage: longQuestion,
            }),
          ]}
        />,
      );

      expect(screen.getByText(new RegExp('a{60}\\.\\.\\.'))).toBeInTheDocument();
    });
  });

  describe('Three facts card', () => {
    const agentMessage = (body: Record<string, unknown>) => ({
      id: '1',
      pseudonym: 'Event Assistant',
      createdAt: '2025-10-17T12:00:00Z',
      body,
      channels: ['pregame'],
      conversation: 'conv-1',
      pseudonymId: 'ea-1',
      fromAgent: true,
      pause: false,
      visible: true,
      upVotes: [],
      downVotes: [],
    });

    it('renders each fact and the invitation line for a threeFacts message', () => {
      render(
        <GroupChatPanel
          {...baseProps}
          messages={[
            agentMessage({
              type: 'threeFacts',
              facts: ['Fact one', 'Fact two', 'Fact three'],
              invitation: 'Say hello below!',
            }),
          ]}
        />,
      );

      expect(screen.getByText('Fun Facts')).toBeInTheDocument();
      expect(screen.getByText('Fact one')).toBeInTheDocument();
      expect(screen.getByText('Fact two')).toBeInTheDocument();
      expect(screen.getByText('Fact three')).toBeInTheDocument();
      expect(screen.getByText('Say hello below!')).toBeInTheDocument();
    });

    it('numbers the facts in order, with no connecting line between them', () => {
      render(
        <GroupChatPanel
          {...baseProps}
          messages={[
            agentMessage({
              type: 'threeFacts',
              facts: ['Fact one', 'Fact two', 'Fact three'],
              invitation: 'Say hello below!',
            }),
          ]}
        />,
      );

      const badges = screen.getAllByText(/^[123]$/);
      expect(badges.map((b) => b.textContent)).toEqual(['1', '2', '3']);
    });

    it('alternates a strongly contrasting row background across facts', () => {
      render(
        <GroupChatPanel
          {...baseProps}
          messages={[
            agentMessage({
              type: 'threeFacts',
              facts: ['Fact one', 'Fact two', 'Fact three'],
              invitation: 'Say hello below!',
            }),
          ]}
        />,
      );

      // Every other fact's row gets a visibly contrasting tint, so they read as distinct lines.
      expect(screen.getByText('Fact one').parentElement?.className).not.toMatch(/bg-\[#4845D2\]\/20/);
      expect(screen.getByText('Fact two').parentElement?.className).toMatch(/bg-\[#4845D2\]\/20/);
      expect(screen.getByText('Fact three').parentElement?.className).not.toMatch(/bg-\[#4845D2\]\/20/);
    });

    it('renders without an invitation line when none is provided', () => {
      render(
        <GroupChatPanel
          {...baseProps}
          messages={[agentMessage({ type: 'threeFacts', facts: ['Fact one', 'Fact two', 'Fact three'] })]}
        />,
      );

      expect(screen.getByText('Fact one')).toBeInTheDocument();
      expect(screen.queryByText('Say hello below!')).not.toBeInTheDocument();
    });

    it('falls back to a plain assistant bubble when facts is missing or empty', () => {
      render(
        <GroupChatPanel
          {...baseProps}
          messages={[agentMessage({ type: 'threeFacts', text: 'Just plain text, no facts array' })]}
        />,
      );

      expect(screen.getByText('Just plain text, no facts array')).toBeInTheDocument();
      expect(screen.queryByText('Fun Facts')).not.toBeInTheDocument();
    });
  });

  describe('Goal pill', () => {
    const agentMessage = (body: Record<string, unknown>) => ({
      id: '1',
      pseudonym: 'Event Assistant',
      createdAt: '2025-10-17T12:00:00Z',
      body,
      channels: ['chat'],
      conversation: 'conv-1',
      pseudonymId: 'ea-1',
      fromAgent: true,
      pause: false,
      visible: true,
      upVotes: [],
      downVotes: [],
    });

    it('shows a pill naming the goal when body.goal is present', () => {
      render(
        <GroupChatPanel {...baseProps} messages={[agentMessage({ text: 'Nudge', goal: 'Encourage participation' })]} />,
      );

      expect(screen.getByText('Encourage participation')).toBeInTheDocument();
      expect(screen.getByRole('note', { name: 'Generated for goal: Encourage participation' })).toBeInTheDocument();
    });

    it('shows no pill when body.goal is absent', () => {
      render(<GroupChatPanel {...baseProps} messages={[agentMessage({ text: 'Just a normal response' })]} />);

      expect(screen.queryByRole('note', { name: /Generated for goal/ })).not.toBeInTheDocument();
    });

    it('gives the same goal label the same dot color across messages', () => {
      render(
        <GroupChatPanel
          {...baseProps}
          messages={[
            agentMessage({ id: '1', text: 'First nudge', goal: 'Encourage participation' }),
            agentMessage({ id: '2', text: 'Second nudge', goal: 'Encourage participation' }),
          ]}
        />,
      );

      const pills = screen.getAllByRole('note', { name: 'Generated for goal: Encourage participation' });
      expect(pills).toHaveLength(2);
      const dotColor = (pill: HTMLElement) => (pill.querySelector('span')?.getAttribute('style') ?? '').trim();
      expect(dotColor(pills[0])).toBe(dotColor(pills[1]));
    });

    it('shows a pill on a goal-generated poll message too', () => {
      render(
        <GroupChatPanel
          {...baseProps}
          messages={[
            agentMessage({
              type: 'poll',
              text: 'Quick check-in',
              goal: 'Gauge sentiment',
              pollId: 'poll-1',
              choices: ['Yes', 'No'],
            }),
          ]}
        />,
      );

      expect(screen.getByText('Gauge sentiment')).toBeInTheDocument();
    });
  });

  describe('Thinking Bot Icon', () => {
    it('shows thinking bot icon when waiting for non-threaded response', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'User message' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const { container } = render(<GroupChatPanel {...baseProps} messages={messages} waitingForResponse={true} />);

      // Should show thinking indicator with bouncing bot icon
      const bouncingIcon = container.querySelector('.animate-bounce');
      expect(bouncingIcon).toBeInTheDocument();
      expect(screen.getByText('thinking...')).toBeInTheDocument();
    });

    it('does not show thinking bot icon when waitingForResponse is false', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'User message' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const { container } = render(<GroupChatPanel {...baseProps} messages={messages} waitingForResponse={false} />);

      const bouncingIcon = container.querySelector('.animate-bounce');
      expect(bouncingIcon).not.toBeInTheDocument();
      expect(screen.queryByText('thinking...')).not.toBeInTheDocument();
    });

    it('does not show thinking bot icon in main chat when waiting for threaded reply', () => {
      const parentMessage = {
        id: 'parent-1',
        pseudonym: 'Alice',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'Parent message' },
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'alice-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      const userReply = {
        id: 'reply-1',
        pseudonym: 'Alice',
        createdAt: '2025-10-17T12:01:00Z',
        body: { text: 'User reply in thread' },
        parentMessage: 'parent-1',
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'alice-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      const { container } = render(
        <GroupChatPanel {...baseProps} messages={[parentMessage, userReply]} waitingForResponse={true} />,
      );

      // Main chat should NOT show thinking indicator when waiting for threaded reply
      const bouncingIcons = container.querySelectorAll('.animate-bounce');
      expect(bouncingIcons.length).toBe(0);
      expect(screen.queryByText('thinking...')).not.toBeInTheDocument();
    });

    it('shows thinking bot icon below the last parent message', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'First message' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
        {
          id: '2',
          pseudonym: 'Bob',
          createdAt: '2025-10-17T12:01:00Z',
          body: { text: 'Second message' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'bob-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const { container } = render(<GroupChatPanel {...baseProps} messages={messages} waitingForResponse={true} />);

      // Both messages should be visible
      expect(screen.getByText('First message')).toBeInTheDocument();
      expect(screen.getByText('Second message')).toBeInTheDocument();

      // Thinking indicator should also be visible
      expect(screen.getByText('thinking...')).toBeInTheDocument();
      const bouncingIcon = container.querySelector('.animate-bounce');
      expect(bouncingIcon).toBeInTheDocument();
    });

    it('removes thinking indicator when bot response arrives', async () => {
      const initialMessages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'User question' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      const { rerender, container } = render(
        <GroupChatPanel {...baseProps} messages={initialMessages} waitingForResponse={true} />,
      );

      // Verify thinking indicator is shown
      expect(screen.getByText('thinking...')).toBeInTheDocument();
      let bouncingIcon = container.querySelector('.animate-bounce');
      expect(bouncingIcon).toBeInTheDocument();

      // Add bot response and remove waiting state
      const messagesWithResponse = [
        ...initialMessages,
        {
          id: '2',
          pseudonym: 'Berkie',
          createdAt: '2025-10-17T12:01:00Z',
          body: { text: 'Bot response' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'berkie-1',
          fromAgent: true,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      rerender(<GroupChatPanel {...baseProps} messages={messagesWithResponse} waitingForResponse={false} />);

      // Verify thinking indicator is removed
      await waitFor(() => {
        expect(screen.queryByText('thinking...')).not.toBeInTheDocument();
      });
      bouncingIcon = container.querySelector('.animate-bounce');
      expect(bouncingIcon).not.toBeInTheDocument();

      // Verify bot response is displayed
      expect(screen.getByText('Bot response')).toBeInTheDocument();
    });

    it('shows thinking indicator above message input area', () => {
      const messages = [
        {
          id: '1',
          pseudonym: 'Alice',
          createdAt: '2025-10-17T12:00:00Z',
          body: { text: 'User message' },
          channels: ['chat'],
          conversation: 'conv-1',
          pseudonymId: 'alice-1',
          fromAgent: false,
          pause: false,
          visible: true,
          upVotes: [],
          downVotes: [],
        },
      ];

      render(<GroupChatPanel {...baseProps} messages={messages} waitingForResponse={true} />);

      // Both thinking indicator and message input should be present
      expect(screen.getByText('thinking...')).toBeInTheDocument();
      expect(screen.getByTestId('message-input')).toBeInTheDocument();
    });
  });

  describe('Scroll-to-bottom button', () => {
    it('is not rendered when user is at the bottom', () => {
      (useAutoScroll as jest.Mock).mockReturnValue({
        messagesContainerRef: { current: null },
        messagesEndRef: { current: null },
        scrollToBottom: jest.fn(),
        isAtBottom: true,
      });

      render(<GroupChatPanel {...baseProps} />);

      expect(screen.queryByRole('button', { name: /scroll to latest messages/i })).not.toBeInTheDocument();
    });

    it('appears when the user has scrolled up', () => {
      (useAutoScroll as jest.Mock).mockReturnValue({
        messagesContainerRef: { current: null },
        messagesEndRef: { current: null },
        scrollToBottom: jest.fn(),
        isAtBottom: false,
      });

      render(<GroupChatPanel {...baseProps} />);

      expect(screen.getByRole('button', { name: /scroll to latest messages/i })).toBeInTheDocument();
    });

    it('calls scrollToBottom when clicked', async () => {
      const mockScrollToBottom = jest.fn();
      (useAutoScroll as jest.Mock).mockReturnValue({
        messagesContainerRef: { current: null },
        messagesEndRef: { current: null },
        scrollToBottom: mockScrollToBottom,
        isAtBottom: false,
      });

      const user = userEvent.setup();
      render(<GroupChatPanel {...baseProps} />);

      await user.click(screen.getByRole('button', { name: /scroll to latest messages/i }));

      expect(mockScrollToBottom).toHaveBeenCalledTimes(1);
    });

    it('moves focus to the message input when clicked', async () => {
      (useAutoScroll as jest.Mock).mockReturnValue({
        messagesContainerRef: { current: null },
        messagesEndRef: { current: null },
        scrollToBottom: jest.fn(),
        isAtBottom: false,
      });

      const user = userEvent.setup();
      render(<GroupChatPanel {...baseProps} />);

      await user.click(screen.getByRole('button', { name: /scroll to latest messages/i }));

      /* The handler focuses the first focusable input inside the MessageInput
         wrapper. In tests the mock renders an <input data-testid="message-input-field">,
         so that element should receive focus. */
      expect(document.activeElement).toBe(screen.getByTestId('message-input-field'));
    });
  });

  describe('Poll message support', () => {
    const pollMessage = {
      id: 'poll-msg-1',
      pseudonym: 'Berkie',
      createdAt: '2025-10-17T12:00:00Z',
      body: {
        type: 'poll',
        pollId: 'poll-1',
        text: 'What do you think?',
        title: 'Favourite colour?',
        choices: ['Red', 'Blue', 'Green'],
        multiSelect: false,
        allowNewChoices: false,
        whenResultsVisible: 'always',
      },
      bodyType: 'json',
      fromAgent: true,
      channels: ['chat'],
      conversation: 'conv-1',
      pseudonymId: 'berkie-1',
      pause: false,
      visible: true,
      upVotes: [],
      downVotes: [],
    };

    it('renders PollMessage for a poll-type agent message', () => {
      render(<GroupChatPanel {...baseProps} messages={[pollMessage]} />);
      expect(screen.getByTestId('poll-message')).toBeInTheDocument();
      expect(screen.getByTestId('poll-title')).toHaveTextContent('Favourite colour?');
    });

    it('passes counts from pollCounts to PollMessage', () => {
      const counts = { Red: 3, Blue: 7, Green: 1 };
      render(<GroupChatPanel {...baseProps} messages={[pollMessage]} pollCounts={{ 'poll-1': counts }} />);
      expect(screen.getByTestId('poll-counts')).toHaveTextContent(JSON.stringify(counts));
    });

    it('lays the poll out for the shared screen in the presentation view', () => {
      render(<GroupChatPanel {...baseProps} messages={[pollMessage]} presentation />);
      expect(screen.getByTestId('poll-message')).toHaveAttribute('data-presentation', 'true');
    });

    it('passes null counts when pollId is not in pollCounts', () => {
      render(<GroupChatPanel {...baseProps} messages={[pollMessage]} pollCounts={{}} />);
      expect(screen.getByTestId('poll-counts')).toHaveTextContent('null');
    });

    it('does not render PollMessage for regular text messages', () => {
      const textMessage = {
        id: 'msg-1',
        pseudonym: 'Alice',
        createdAt: '2025-10-17T12:00:00Z',
        body: 'Hello world',
        bodyType: 'text',
        fromAgent: false,
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'alice-1',
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };
      render(<GroupChatPanel {...baseProps} messages={[textMessage]} />);
      expect(screen.queryByTestId('poll-message')).not.toBeInTheDocument();
    });

    it('renders both a poll message and a text message in the same list', () => {
      const textMessage = {
        id: 'msg-1',
        pseudonym: 'Alice',
        createdAt: '2025-10-17T12:01:00Z',
        body: { text: 'Great poll!' },
        bodyType: 'text',
        fromAgent: false,
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'alice-1',
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };
      render(<GroupChatPanel {...baseProps} messages={[pollMessage, textMessage]} />);
      expect(screen.getByTestId('poll-message')).toBeInTheDocument();
      expect(screen.getByText('Great poll!')).toBeInTheDocument();
    });
  });

  describe('Unpacker explanation posts', () => {
    const unpackPost = {
      id: 'unpack-post-1',
      pseudonym: 'Berkie',
      createdAt: '2025-10-17T12:00:00Z',
      bodyType: 'json',
      body: {
        type: 'unpack_explanation',
        mode: 'passage',
        destination: 'groupChat',
        chunkIds: ['chunk-1'],
        passage: { start: '2025-10-17T11:59:00Z', end: '2025-10-17T11:59:20Z' },
        quote: 'Precedent decays under what we call doctrinal half-life.',
        whatTheyreSaying: "A ruling's influence fades at a steady rate.",
        whyItMatters: 'It explains why lower courts lean on a few rulings.',
        headline: 'What the speaker meant by "doctrinal half-life"',
        footer: 'A participant asked Berkie to share this.',
        text: 'Plain-text copy.',
      },
      channels: ['chat'],
      conversation: 'conv-1',
      pseudonymId: 'agent-1',
      fromAgent: true,
      pause: false,
      visible: true,
      upVotes: [],
      downVotes: [],
    };

    beforeEach(() => {
      Element.prototype.scrollIntoView = jest.fn();
    });

    it('shows the post as an Unpacker card', () => {
      render(<GroupChatPanel {...baseProps} messages={[unpackPost]} />);

      expect(screen.getByRole('article', { name: /^Shared Berkie's explanation/ })).toBeInTheDocument();
      expect(screen.getByText('"Precedent decays under what we call doctrinal half-life."')).toBeInTheDocument();
    });

    it('draws a visual inside its post, behind "See a visual", never as a message of its own', async () => {
      const post = { ...unpackPost, body: { ...unpackPost.body, expectsVisual: true } };
      const visual = {
        id: 'visual-1',
        pseudonym: 'Berkie',
        createdAt: '2025-10-17T12:00:20Z',
        bodyType: 'multimodal',
        body: {
          type: 'unpack_visual',
          sourceMessage: 'unpack-post-1',
          status: 'drawn',
          media: [{ type: 'image', data: 'aW1hZ2U=', mimeType: 'image/png' }],
          altText: 'A curve of rulings losing influence',
          text: 'Visual for the explanation above: A curve of rulings losing influence',
        },
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'agent-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };
      render(<GroupChatPanel {...baseProps} messages={[post, visual]} />);

      expect(screen.queryByText(/Visual for the explanation above/)).not.toBeInTheDocument();
      expect(screen.getAllByText('Berkie')).toHaveLength(1);

      await userEvent.click(screen.getByRole('button', { name: 'See a visual' }));

      expect(screen.getByRole('img', { name: 'A curve of rulings losing influence' })).toBeInTheDocument();
    });

    it("shows the assistant's automatic post under the assistant's name, saying how many people asked", () => {
      const footer = "Posted automatically because several people asked about this passage. Their names aren't shown.";
      const automaticPost = { ...unpackPost, body: { ...unpackPost.body, askCount: 3, footer } };

      render(<GroupChatPanel {...baseProps} messages={[automaticPost]} />);

      expect(screen.getByText('Berkie')).toBeInTheDocument();
      expect(screen.getByRole('article', { name: /^3 people asked Berkie to unpack this/ })).toBeInTheDocument();
      expect(screen.getByText(footer)).toBeInTheDocument();
    });

    it('reads a post whose body arrives as a JSON string', () => {
      render(<GroupChatPanel {...baseProps} messages={[{ ...unpackPost, body: JSON.stringify(unpackPost.body) }]} />);

      expect(screen.getByRole('article', { name: /^Shared Berkie's explanation/ })).toBeInTheDocument();
    });

    it('draws the card a participant shared under their pseudonym, without the plain-text footer', () => {
      const shared = {
        ...unpackPost,
        fromAgent: false,
        pseudonym: 'Alice',
        body: { ...unpackPost.body, footer: 'Alice shared this explanation from Berkie.' },
      };

      render(<GroupChatPanel {...baseProps} messages={[shared]} />);

      expect(screen.getByText('Alice')).toBeInTheDocument();
      expect(screen.getByRole('article', { name: /^Shared Berkie's explanation/ })).toBeInTheDocument();
      expect(screen.queryByText('Alice shared this explanation from Berkie.')).not.toBeInTheDocument();
    });

    it("draws the reader's own shared card", () => {
      render(<GroupChatPanel {...baseProps} messages={[{ ...unpackPost, fromAgent: false, pseudonym: 'test-user' }]} />);

      expect(screen.getByRole('article', { name: /^Shared Berkie's explanation/ })).toBeInTheDocument();
    });

    it('scrolls to and focuses the post a Private Chat link points at, then reports it done', async () => {
      const onFocusMessageHandled = jest.fn();
      render(
        <GroupChatPanel
          {...baseProps}
          messages={[unpackPost]}
          focusMessageId="unpack-post-1"
          onFocusMessageHandled={onFocusMessageHandled}
        />,
      );
      const card = screen.getByRole('article');

      await waitFor(() => expect(card).toHaveFocus());
      expect(card.scrollIntoView).toHaveBeenCalled();
      expect(onFocusMessageHandled).toHaveBeenCalled();
    });

    it('waits for a linked post that has not loaded yet', async () => {
      const onFocusMessageHandled = jest.fn();
      const { rerender } = render(
        <GroupChatPanel
          {...baseProps}
          messages={[]}
          focusMessageId="unpack-post-1"
          onFocusMessageHandled={onFocusMessageHandled}
        />,
      );
      expect(onFocusMessageHandled).not.toHaveBeenCalled();

      rerender(
        <GroupChatPanel
          {...baseProps}
          messages={[unpackPost]}
          focusMessageId="unpack-post-1"
          onFocusMessageHandled={onFocusMessageHandled}
        />,
      );

      await waitFor(() => expect(screen.getByRole('article')).toHaveFocus());
      expect(onFocusMessageHandled).toHaveBeenCalled();
    });
  });

  describe('useAutoScroll integration', () => {
    it('passes all messages to useAutoScroll, including thread replies', () => {
      // If GroupChatPanel only passed parentMessages, the hook would never see
      // thread replies — meaning Berkie's threaded responses wouldn't trigger
      // a scroll even when the user is pinned to the bottom.
      const parentMessage = {
        id: 'parent-1',
        pseudonym: 'Alice',
        createdAt: '2025-10-17T12:00:00Z',
        body: { text: 'User question' },
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'alice-1',
        fromAgent: false,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      const threadReply = {
        id: 'reply-1',
        pseudonym: 'Berkie',
        parentMessage: 'parent-1',
        createdAt: '2025-10-17T12:01:00Z',
        body: { text: "Berkie's threaded reply" },
        channels: ['chat'],
        conversation: 'conv-1',
        pseudonymId: 'berkie-1',
        fromAgent: true,
        pause: false,
        visible: true,
        upVotes: [],
        downVotes: [],
      };

      const messages = [parentMessage, threadReply];

      render(<GroupChatPanel {...baseProps} messages={messages} />);

      // The hook should receive the full messages array — both the parent and
      // the thread reply — not just the filtered parentMessages list.
      expect(useAutoScroll).toHaveBeenCalledWith(messages);
    });
  });

  describe('participant presence', () => {
    const participants = [
      { id: 'u1', name: 'Dana Whitfield' },
      { id: 'u2', name: 'Marcus Oyelaran' },
      { id: 'u3', name: 'Priya Natarajan' },
    ];

    it('renders nothing when there are no participants', () => {
      render(<GroupChatPanel {...baseProps} participants={[]} />);
      expect(screen.queryByRole('button', { name: /in this room/i })).not.toBeInTheDocument();
    });

    it('shows the participant count when participants are present', () => {
      render(<GroupChatPanel {...baseProps} participants={participants} />);
      expect(screen.getByRole('button', { name: '3 people in this room' })).toBeInTheDocument();
      expect(screen.getByText('3 here')).toBeInTheDocument();
    });

    it('uses singular wording for exactly one participant', () => {
      render(<GroupChatPanel {...baseProps} participants={[participants[0]]} />);
      expect(screen.getByRole('button', { name: '1 person in this room' })).toBeInTheDocument();
    });

    it('opens a roster listing every participant when clicked', async () => {
      const user = userEvent.setup();
      render(<GroupChatPanel {...baseProps} participants={participants} />);

      expect(screen.queryByText('Dana Whitfield')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /in this room/i }));

      expect(screen.getByText('Dana Whitfield')).toBeInTheDocument();
      expect(screen.getByText('Marcus Oyelaran')).toBeInTheDocument();
      expect(screen.getByText('Priya Natarajan')).toBeInTheDocument();
    });

    it('closes the roster on a second click', async () => {
      const user = userEvent.setup();
      render(<GroupChatPanel {...baseProps} participants={participants} />);

      const rosterButton = screen.getByRole('button', { name: /in this room/i });
      await user.click(rosterButton);
      expect(screen.getByText('Dana Whitfield')).toBeInTheDocument();

      await user.click(rosterButton);
      expect(screen.queryByText('Dana Whitfield')).not.toBeInTheDocument();
    });

    it('caps the avatar stack at 3 even with more participants, but lists everyone in the roster', async () => {
      const user = userEvent.setup();
      const manyParticipants = [
        { id: 'u1', name: 'Dana Whitfield' },
        { id: 'u2', name: 'Marcus Oyelaran' },
        { id: 'u3', name: 'Priya Natarajan' },
        { id: 'u4', name: 'Theo Albrecht' },
        { id: 'u5', name: 'Sana Idris' },
      ];
      render(<GroupChatPanel {...baseProps} participants={manyParticipants} />);

      const rosterButton = screen.getByRole('button', { name: '5 people in this room' });
      // The roster popover isn't mounted until opened, so only the capped stack's own
      // initials are in the DOM at this point.
      expect(within(rosterButton).getAllByText(/^[A-Z]{1,2}$/)).toHaveLength(3);
      expect(within(rosterButton).getByText('5 here')).toBeInTheDocument();

      await user.click(rosterButton);

      manyParticipants.forEach((participant) => {
        expect(screen.getByText(participant.name)).toBeInTheDocument();
      });
    });
  });
});
