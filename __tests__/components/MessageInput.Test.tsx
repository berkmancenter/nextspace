import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'jest-axe';
import { MessageInput } from '../../components/MessageInput';
import { SlashCommand, createSlashCommandEnhancer } from '../../components/enhancers/slashCommandEnhancer';
import { clearMatchMedia, mockMatchMedia } from '../../test-utils/matchMedia';

// Mock scrollIntoView (not available in jsdom)
Element.prototype.scrollIntoView = jest.fn();

describe('MessageInput Component', () => {
  const mockOnSendMessage = jest.fn(() => Promise.resolve(true));
  const mockOnExitControlledMode = jest.fn();

  const mockSlashCommands: SlashCommand[] = [
    {
      command: 'mod',
      description: 'Submit a question to the moderator',
      value: '/mod ',
      conversationTypes: ['eventAssistant'],
    },
    {
      command: 'test',
      description: 'Test command',
      value: '/test ',
    },
  ];

  const defaultProps = {
    pseudonym: 'TestUser',
    label: 'Message Berkie',
    enhancers: [createSlashCommandEnhancer(mockSlashCommands)],
    onSendMessage: mockOnSendMessage,
    waitingForResponse: false,
    controlledMode: null,
    onExitControlledMode: mockOnExitControlledMode,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Basic Rendering', () => {
    it('renders with pseudonym', () => {
      render(<MessageInput {...defaultProps} />);

      expect(screen.getByText(/Writing as TestUser/i)).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Enter your message here')).toBeInTheDocument();
    });

    it('puts focus in the message box when asked to on mount', () => {
      render(<MessageInput {...defaultProps} focusOnMount />);

      expect(screen.getByPlaceholderText('Enter your message here')).toHaveFocus();
    });

    it('leaves focus alone on mount by default', () => {
      render(<MessageInput {...defaultProps} />);

      expect(screen.getByPlaceholderText('Enter your message here')).not.toHaveFocus();
    });

    it('takes focus each time the focus request changes, but not for the starting value', () => {
      const { rerender } = render(<MessageInput {...defaultProps} focusRequest={0} />);
      const input = screen.getByPlaceholderText('Enter your message here');
      expect(input).not.toHaveFocus();

      rerender(<MessageInput {...defaultProps} focusRequest={1} />);
      expect(input).toHaveFocus();

      input.blur();
      rerender(<MessageInput {...defaultProps} focusRequest={2} />);
      expect(input).toHaveFocus();
    });

    it('reminds the writer that the message is shown on screen in the presentation view', () => {
      render(<MessageInput {...defaultProps} shownOnScreen />);

      expect(screen.getByText(/Writing as TestUser · shown on screen/i)).toBeInTheDocument();
    });

    it('offers a Hide button that collapses the composer when onHide is given', async () => {
      const onHide = jest.fn();
      render(<MessageInput {...defaultProps} onHide={onHide} />);

      const hideButton = screen.getByRole('button', { name: /hide/i });
      expect(hideButton).toHaveAttribute('aria-expanded', 'true');
      await userEvent.click(hideButton);
      expect(onHide).toHaveBeenCalledTimes(1);
    });

    it('groups the mode close button with Hide, away from the "Writing as" label', () => {
      render(
        <MessageInput
          {...defaultProps}
          controlledMode={{ prefix: '/poll', icon: null, label: 'Poll' }}
          onHide={jest.fn()}
        />,
      );

      const closeButton = screen.getByRole('button', { name: 'Exit Poll' });
      const hideButton = screen.getByRole('button', { name: 'Hide composer' });
      expect(closeButton.parentElement).toBe(hideButton.parentElement);
      expect(hideButton.parentElement).not.toContainElement(screen.getByText(/Writing as TestUser/i));
    });

    it('describes the message box with the mode label, so a screen reader hears what it is writing', () => {
      render(
        <MessageInput
          {...defaultProps}
          controlledMode={{ prefix: 'Follow-up: ', icon: null, label: 'Asking about: Precedent' }}
        />,
      );

      expect(screen.getByText('Asking about: Precedent')).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Enter your message here')).toHaveAccessibleDescription(
        'Writing as TestUser Asking about: Precedent',
      );
    });

    it('names the message box after the chat and describes it with the pseudonym', () => {
      render(<MessageInput {...defaultProps} label="Message the group" />);

      const input = screen.getByRole('textbox', { name: 'Message the group' });
      expect(input).toHaveAccessibleDescription('Writing as TestUser');
      expect(screen.getByText('Message the group').tagName).toBe('LABEL');
    });

    it('shows the placeholder it is given', () => {
      render(<MessageInput {...defaultProps} placeholder="Message all" />);

      expect(screen.getByRole('textbox', { name: 'Message Berkie' })).toHaveAttribute('placeholder', 'Message all');
    });

    describe('on a phone-width screen', () => {
      afterEach(clearMatchMedia);

      it('shows the phone placeholder below 640 pixels, where the layout switches to its phone spacing', () => {
        mockMatchMedia((query) => query === '(max-width: 639.98px)');
        render(<MessageInput {...defaultProps} placeholder="Message all, or @Berkie" phonePlaceholder="Message all" />);

        expect(screen.getByRole('textbox')).toHaveAttribute('placeholder', 'Message all');
      });

      it('keeps the wide placeholder at 640 pixels and up', () => {
        mockMatchMedia(() => false);
        render(<MessageInput {...defaultProps} placeholder="Message all, or @Berkie" phonePlaceholder="Message all" />);

        expect(screen.getByRole('textbox')).toHaveAttribute('placeholder', 'Message all, or @Berkie');
      });
    });

    it('keeps the send button beside the text field, in the same box', () => {
      render(<MessageInput {...defaultProps} />);

      expect(screen.getByRole('textbox').parentElement).toContainElement(screen.getByLabelText('send message'));
    });

    it('has no accessibility violations', async () => {
      const { container } = render(<MessageInput {...defaultProps} />);

      expect(await axe(container)).toHaveNoViolations();
    });

    it('has no accessibility violations in a mode on the presentation screen', async () => {
      const { container } = render(
        <MessageInput
          {...defaultProps}
          controlledMode={{ prefix: '/poll', icon: null, label: 'Poll' }}
          onHide={jest.fn()}
          shownOnScreen
        />,
      );

      expect(await axe(container)).toHaveNoViolations();
    });

    it('has no Hide button outside the presentation view', () => {
      render(<MessageInput {...defaultProps} />);

      expect(screen.queryByRole('button', { name: /hide/i })).not.toBeInTheDocument();
    });

    it('does not render when pseudonym is null', () => {
      const { container } = render(<MessageInput {...defaultProps} pseudonym={null} />);

      expect(container.firstChild).toBeNull();
    });
  });

  describe('Catch me up', () => {
    const helpText = 'A short summary of the last 60 seconds, in your Private Chat. Only you see it.';

    it('shows no Catch me up button unless the chat offers one', () => {
      render(<MessageInput {...defaultProps} />);

      expect(screen.queryByRole('button', { name: 'Catch me up' })).not.toBeInTheDocument();
    });

    it('sits beside the rounded box, outside it, and asks for a catch-up when pressed', async () => {
      const onCatchUp = jest.fn();
      render(<MessageInput {...defaultProps} catchUp={{ onCatchUp, sent: false }} />);

      const button = screen.getByRole('button', { name: 'Catch me up' });
      await userEvent.click(button);

      const pill = screen.getByRole('textbox').parentElement!;
      expect(pill).not.toContainElement(button);
      expect(pill.parentElement).toContainElement(button);
      expect(onCatchUp).toHaveBeenCalledTimes(1);
    });

    it('explains what Catch me up does on hover and on keyboard focus, without renaming the button', async () => {
      render(<MessageInput {...defaultProps} catchUp={{ onCatchUp: jest.fn(), sent: false }} />);
      const button = screen.getByRole('button', { name: 'Catch me up' });

      await userEvent.hover(button);
      expect(await screen.findByRole('tooltip')).toHaveTextContent(helpText);
      expect(button).toHaveAccessibleDescription(helpText);

      await userEvent.unhover(button);
      await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
      button.focus();
      expect(await screen.findByRole('tooltip')).toHaveTextContent(helpText);
    });

    it('says the catch-up was sent and stays focusable but inert', async () => {
      const onCatchUp = jest.fn();
      render(<MessageInput {...defaultProps} catchUp={{ onCatchUp, sent: true }} />);
      const button = screen.getByRole('button', { name: 'Sent to Private Chat' });

      button.focus();
      await userEvent.click(button);

      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).toHaveFocus();
      expect(onCatchUp).not.toHaveBeenCalled();
    });

    it('opens Private Chat instead, once sent, when the chat it sits in is not Private Chat', async () => {
      const onCatchUp = jest.fn();
      const onViewSent = jest.fn();
      render(<MessageInput {...defaultProps} catchUp={{ onCatchUp, sent: true, onViewSent }} />);
      const button = screen.getByRole('button', { name: 'Sent to Private Chat' });

      await userEvent.click(button);

      expect(button).not.toHaveAttribute('aria-disabled', 'true');
      expect(onViewSent).toHaveBeenCalledTimes(1);
      expect(onCatchUp).not.toHaveBeenCalled();
    });

    it('stays inert while the assistant is answering something else', async () => {
      const onCatchUp = jest.fn();
      render(<MessageInput {...defaultProps} catchUp={{ onCatchUp, sent: false, waiting: true }} />);
      const button = screen.getByRole('button', { name: 'Catch me up' });

      await userEvent.click(button);

      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(onCatchUp).not.toHaveBeenCalled();
    });

    it('has no accessibility violations, before and after a press', async () => {
      const { container, rerender } = render(
        <MessageInput {...defaultProps} catchUp={{ onCatchUp: jest.fn(), sent: false }} />,
      );
      expect(await axe(container)).toHaveNoViolations();

      rerender(<MessageInput {...defaultProps} catchUp={{ onCatchUp: jest.fn(), sent: true }} />);
      expect(await axe(container)).toHaveNoViolations();
    });
  });

  describe('Button State', () => {
    it('disables send button when message is empty', () => {
      render(<MessageInput {...defaultProps} />);

      const sendButton = screen.getByLabelText('send message');
      expect(sendButton).toBeDisabled();
    });

    it('enables send button when message has content', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here');
      const sendButton = screen.getByLabelText('send message');

      expect(sendButton).toBeDisabled();

      await user.type(input, 'Hello');

      expect(sendButton).not.toBeDisabled();
    });

    it('disables send button while waiting for response', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} waitingForResponse={true} />);

      const input = screen.getByPlaceholderText('Enter your message here');
      const sendButton = screen.getByLabelText('send message');

      await user.type(input, 'Hello');

      // Should still be disabled even with text because waitingForResponse is true
      expect(sendButton).toBeDisabled();
    });
  });

  describe('Message Sending', () => {
    it('sends message when send button is clicked', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here');
      const sendButton = screen.getByLabelText('send message');

      await user.type(input, 'Test message');
      await user.click(sendButton);

      expect(mockOnSendMessage).toHaveBeenCalledWith('Test message');
    });

    it('sends message when Enter key is pressed', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here');

      await user.type(input, 'Test message{Enter}');

      expect(mockOnSendMessage).toHaveBeenCalledWith('Test message');
    });

    it('clears input after sending message successfully', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here') as HTMLInputElement;
      const sendButton = screen.getByLabelText('send message');

      await user.type(input, 'Test message');
      await user.click(sendButton);

      await waitFor(() => {
        expect(input.value).toBe('');
      });
    });

    it('does not clear input after sending message unsuccessfully', async () => {
      const user = userEvent.setup();
      defaultProps.onSendMessage = jest.fn(() => Promise.resolve(false));
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here') as HTMLInputElement;
      const sendButton = screen.getByLabelText('send message');

      await user.type(input, 'Test message');
      await user.click(sendButton);

      await waitFor(() => {
        expect(input.value).toBe('Test message');
      });

      // Reset props
      defaultProps.onSendMessage = mockOnSendMessage;
    });

    it('does not send empty message', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here');

      // Try to send with just Enter (no message)
      await user.click(input);
      await user.keyboard('{Enter}');

      expect(mockOnSendMessage).not.toHaveBeenCalled();
    });

    it('does not send whitespace-only message', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here');
      await user.type(input, '   {Enter}');

      expect(mockOnSendMessage).not.toHaveBeenCalled();
    });

    it('clears input immediately on send before server responds', async () => {
      let resolveSend!: (value: boolean) => void;
      const slowSend = jest.fn(
        () =>
          new Promise<boolean>((resolve) => {
            resolveSend = resolve;
          }),
      );

      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} onSendMessage={slowSend} />);

      const input = screen.getByPlaceholderText('Enter your message here') as HTMLInputElement;
      await user.type(input, 'Test message{Enter}');

      // Input should be cleared before the promise resolves
      expect(input.value).toBe('');

      resolveSend(true);
    });

    it('does not send duplicate when Enter is pressed twice rapidly', async () => {
      let resolveFirst!: (value: boolean) => void;
      const slowSend = jest.fn(
        () =>
          new Promise<boolean>((resolve) => {
            resolveFirst = resolve;
          }),
      );

      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} onSendMessage={slowSend} />);

      const input = screen.getByPlaceholderText('Enter your message here');
      await user.type(input, 'Test message{Enter}');

      // Input is cleared immediately; second Enter on empty input should not send
      await user.keyboard('{Enter}');

      expect(slowSend).toHaveBeenCalledTimes(1);

      resolveFirst(true);
    });

    it('sends message with slash command prefix', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here');
      await user.type(input, '/mod my question');
      await user.keyboard('{Enter}');

      expect(mockOnSendMessage).toHaveBeenCalledWith('/mod my question');
    });
  });

  describe('Slash Command Functionality', () => {
    it("shows slash command menu when typing '/'", async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here');
      await user.type(input, '/');

      await waitFor(() => {
        expect(screen.getByText('/mod')).toBeInTheDocument();
        expect(screen.getByText('Submit a question to the moderator')).toBeInTheDocument();
      });
    });

    it('hides slash command menu when space is typed after command', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here');
      await user.type(input, '/mod ');

      await waitFor(() => {
        expect(screen.queryByText('Submit a question to the moderator')).not.toBeInTheDocument();
      });
    });

    it('hides slash command menu when input is cleared', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here');
      await user.type(input, '/');

      await waitFor(() => {
        expect(screen.getByText('/mod')).toBeInTheDocument();
      });

      await user.clear(input);

      await waitFor(() => {
        expect(screen.queryByText('/mod')).not.toBeInTheDocument();
      });
    });

    it('selects slash command when clicked', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here') as HTMLInputElement;
      await user.type(input, '/');

      await waitFor(() => {
        expect(screen.getByText('/mod')).toBeInTheDocument();
      });

      const modCommand = screen.getByText('/mod');
      await user.click(modCommand);

      await waitFor(() => {
        expect(input.value).toBe('/mod ');
        expect(screen.queryByText('Submit a question to the moderator')).not.toBeInTheDocument();
      });
    });

    it('positions cursor at end of command after selection', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here') as HTMLInputElement;
      await user.type(input, '/');

      await waitFor(() => {
        expect(screen.getByText('/mod')).toBeInTheDocument();
      });

      const modCommand = screen.getByText('/mod');
      await user.click(modCommand);

      await waitFor(() => {
        expect(input.selectionStart).toBe(5); // "/mod " length
        expect(input.selectionEnd).toBe(5);
      });
    });

    it('allows typing after slash command selection', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here') as HTMLInputElement;
      await user.type(input, '/');

      await waitFor(() => {
        expect(screen.getByText('/mod')).toBeInTheDocument();
      });

      const modCommand = screen.getByText('/mod');
      await user.click(modCommand);

      await waitFor(() => {
        expect(input.value).toBe('/mod ');
      });

      await user.type(input, 'my question');

      expect(input.value).toBe('/mod my question');
    });

    it('filters commands based on typed text', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here');
      await user.type(input, '/m');

      await waitFor(() => {
        expect(screen.getByText('/mod')).toBeInTheDocument();
        expect(screen.queryByText('/test')).not.toBeInTheDocument();
      });
    });

    it('does not show slash menu when typing regular text', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here');
      await user.type(input, 'regular message');

      expect(screen.queryByText('/mod')).not.toBeInTheDocument();
    });

    it('does not show slash menu when typing slash mid-message', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here');
      await user.type(input, 'check out http://example.com');

      expect(screen.queryByText('/mod')).not.toBeInTheDocument();
    });

    it('selects slash command when Tab is pressed', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here') as HTMLInputElement;
      await user.type(input, '/');

      await waitFor(() => {
        expect(screen.getByText('/mod')).toBeInTheDocument();
      });

      // Press Tab to select the highlighted command
      await user.keyboard('{Tab}');

      await waitFor(() => {
        expect(input.value).toBe('/mod ');
        expect(screen.queryByText('Submit a question to the moderator')).not.toBeInTheDocument();
      });

      // Message should not have been sent yet
      expect(mockOnSendMessage).not.toHaveBeenCalled();
    });

    it('sends message with a single Enter after Tab completes a command', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here') as HTMLInputElement;

      // Type slash, Tab-complete to "/mod ", then add text and send with one Enter
      await user.type(input, '/');
      await waitFor(() => expect(screen.getByText('/mod')).toBeInTheDocument());

      await user.keyboard('{Tab}');
      await waitFor(() => expect(input.value).toBe('/mod '));

      await user.type(input, 'my question');
      await user.keyboard('{Enter}');

      await waitFor(() => {
        expect(mockOnSendMessage).toHaveBeenCalledTimes(1);
        expect(mockOnSendMessage).toHaveBeenCalledWith('/mod my question');
      });
    });

    it('does not send message when Enter selects a slash command', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here') as HTMLInputElement;
      await user.type(input, '/');

      await waitFor(() => {
        expect(screen.getByText('/mod')).toBeInTheDocument();
      });

      // Press Enter to select the command
      await user.keyboard('{Enter}');

      await waitFor(() => {
        expect(input.value).toBe('/mod ');
      });

      // Message should not have been sent
      expect(mockOnSendMessage).not.toHaveBeenCalled();
    });
  });

  describe('Controlled Mode', () => {
    it('displays controlled mode label', () => {
      const controlledMode = {
        prefix: '/feedback|',
        icon: <span>📝</span>,
        label: 'Feedback Mode',
      };

      render(<MessageInput {...defaultProps} controlledMode={controlledMode} />);

      expect(screen.getByText(/Feedback Mode/i)).toBeInTheDocument();
    });

    it('shows exit button in controlled mode', () => {
      const controlledMode = {
        prefix: '/feedback|',
        icon: null,
        label: 'Feedback Mode',
      };

      render(<MessageInput {...defaultProps} controlledMode={controlledMode} />);

      const closeButton = screen.getByRole('button', { name: 'Exit Feedback Mode' });
      expect(closeButton).toBeInTheDocument();
    });

    it('calls onExitControlledMode when exit button is clicked', async () => {
      const user = userEvent.setup();
      const controlledMode = {
        prefix: '/feedback|',
        icon: null,
        label: 'Feedback Mode',
      };

      render(<MessageInput {...defaultProps} controlledMode={controlledMode} />);

      // Find the close icon button
      const closeButtons = screen.getAllByRole('button');
      const exitButton = closeButtons.find((button) => button.querySelector("svg[data-testid='CloseIcon']"));

      expect(exitButton).toBeDefined();
      await user.click(exitButton!);

      expect(mockOnExitControlledMode).toHaveBeenCalled();
    });

    it('clears input when entering controlled mode', async () => {
      const { rerender } = render(<MessageInput {...defaultProps} />);

      const user = userEvent.setup();
      const input = screen.getByPlaceholderText('Enter your message here') as HTMLInputElement;

      await user.type(input, 'Some text');
      expect(input.value).toBe('Some text');

      // Enter controlled mode
      const controlledMode = {
        prefix: '/feedback|',
        icon: null,
        label: 'Feedback Mode',
      };

      rerender(<MessageInput {...defaultProps} controlledMode={controlledMode} />);

      await waitFor(() => {
        expect(input.value).toBe('');
      });
    });
  });

  describe('Pseudonym Info Popover', () => {
    it('renders the info button next to the pseudonym', () => {
      render(<MessageInput {...defaultProps} />);

      expect(screen.getByRole('button', { name: 'Pseudonym info' })).toBeInTheDocument();
    });

    it('opens popover when info button is clicked', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      await user.click(screen.getByRole('button', { name: 'Pseudonym info' }));

      expect(screen.getByText(/who are you today/i)).toBeInTheDocument();
      expect(screen.getByText(/not even the ai knows your real name/i)).toBeInTheDocument();
    });

    it('does not show fun fact section when pseudonymFunFact is not provided', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      await user.click(screen.getByRole('button', { name: 'Pseudonym info' }));

      expect(screen.queryByText(/fun fact/i)).not.toBeInTheDocument();
    });

    it('shows fun fact when pseudonymFunFact is provided', async () => {
      const user = userEvent.setup();
      render(
        <MessageInput
          {...defaultProps}
          pseudonymFunFact="The name 'Velvet Fox' is inspired by a real subspecies native to the Pacific Northwest."
        />,
      );

      await user.click(screen.getByRole('button', { name: 'Pseudonym info' }));

      expect(screen.getByText(/fun fact/i)).toBeInTheDocument();
      expect(screen.getByText(/Velvet Fox/i)).toBeInTheDocument();
    });

    it('closes popover when clicking away', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} pseudonymFunFact="Some fun fact." />);

      await user.click(screen.getByRole('button', { name: 'Pseudonym info' }));
      expect(screen.getByText(/who are you today/i)).toBeInTheDocument();

      await user.keyboard('{Escape}');

      await waitFor(() => {
        expect(screen.queryByText(/who are you today/i)).not.toBeInTheDocument();
      });
    });
  });

  describe('Multiple Messages', () => {
    it('allows typing and sending multiple messages', async () => {
      const user = userEvent.setup();
      render(<MessageInput {...defaultProps} />);

      const input = screen.getByPlaceholderText('Enter your message here');

      // Send first message
      await user.type(input, 'First message{Enter}');
      await waitFor(() => {
        expect(mockOnSendMessage).toHaveBeenCalledWith('First message');
      });

      // Send second message
      await user.type(input, 'Second message{Enter}');
      await waitFor(() => {
        expect(mockOnSendMessage).toHaveBeenCalledWith('Second message');
      });

      expect(mockOnSendMessage).toHaveBeenCalledTimes(2);
    });
  });
});
