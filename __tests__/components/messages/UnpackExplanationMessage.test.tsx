import React from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'jest-axe';
import { UnpackExplanationMessage } from '../../../components/messages/UnpackExplanationMessage';
import { PseudonymousMessage, UnpackShareOutcome } from '../../../types.internal';
import { ConversationTypeProvider } from '../../../context/ConversationTypeContext';
import { shortenQuote, UNPACK_VISUAL_GIVE_UP_MS } from '../../../utils/unpackPassage';

// Built from local time so the "Said at" assertion holds in any time zone.
const passageStart = new Date(2025, 9, 17, 10, 43, 5).toISOString();
const passageEnd = new Date(2025, 9, 17, 10, 43, 40).toISOString();

const makeExplanationMessage = (bodyOverrides: Record<string, unknown> = {}): PseudonymousMessage => ({
  id: 'msg-1',
  pseudonym: 'Berkie',
  pseudonymId: 'agent-1',
  createdAt: '2025-10-17T10:44:00Z',
  body: {
    type: 'unpack_explanation',
    mode: 'passage',
    destination: 'privateChat',
    chunkIds: ['chunk-1', 'chunk-2'],
    passage: { start: passageStart, end: passageEnd },
    quote: 'Courts read the Fourth Amendment narrowly when it comes to metadata.',
    whatTheyreSaying: 'The speaker says courts give phone records less protection than the contents of calls.',
    whyItMatters: 'This is why the talk focuses on records rather than wiretaps.',
    terms: [
      {
        term: 'Fourth Amendment',
        text: 'The part of the US Constitution that limits when the government can search people and their things.',
      },
      { term: 'Metadata', text: 'Information about a call, like who called whom and when, but not what was said.' },
    ],
    headline: 'Why phone records get less protection',
    text: 'Plain-text copy of the explanation.',
    ...bodyOverrides,
  },
  channels: ['direct-user-1-agent-1'],
  conversation: 'conv-1',
  fromAgent: true,
  pause: false,
  visible: true,
  upVotes: [],
  downVotes: [],
});

describe('UnpackExplanationMessage', () => {
  it("shows the passage in its own 'Unpack this' bubble, before the explanation", () => {
    render(<UnpackExplanationMessage message={makeExplanationMessage()} />);
    const quote = '"Courts read the Fourth Amendment narrowly when it comes to metadata."';

    const ask = screen.getByTestId('unpack-ask');
    const explanation = screen.getByTestId('unpack-explanation');

    expect(within(ask).getByText(/^Unpack this/)).toBeInTheDocument();
    expect(within(ask).getByText(quote)).toBeInTheDocument();
    expect(within(explanation).queryByText(quote)).not.toBeInTheDocument();
    expect(ask.compareDocumentPosition(explanation)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('labels the request with when the participant pressed Send, not when the passage was said', () => {
    const sentAt = new Date(2025, 9, 17, 10, 51, 30).toISOString();

    render(<UnpackExplanationMessage message={makeExplanationMessage({ requestedAt: sentAt })} />);

    const label = within(screen.getByTestId('unpack-ask')).getByText(/^Unpack this/);
    expect(label.textContent).toMatch(/^Unpack this · 10:51\sAM$/);
  });

  it("falls back to the card's own time for a card saved before the request time was recorded", () => {
    const cardPostedAt = new Date(2025, 9, 17, 10, 52, 0).toISOString();

    render(<UnpackExplanationMessage message={{ ...makeExplanationMessage(), createdAt: cardPostedAt }} />);

    const label = within(screen.getByTestId('unpack-ask')).getByText(/^Unpack this/);
    expect(label.textContent).toMatch(/^Unpack this · 10:52\sAM$/);
  });

  it('gives a screen reader the quote once, in the request and not again in the card', () => {
    render(<UnpackExplanationMessage message={makeExplanationMessage()} />);

    expect(screen.getAllByText(/Courts read the Fourth Amendment narrowly/)).toHaveLength(1);
  });

  it('says when the passage was said at the top of the explanation', () => {
    render(<UnpackExplanationMessage message={makeExplanationMessage()} />);

    expect(within(screen.getByTestId('unpack-explanation')).getByText(/^Said at 10:43\sAM$/)).toBeInTheDocument();
  });

  it("shows what the speaker is saying under an 'In plain words' heading", () => {
    render(<UnpackExplanationMessage message={makeExplanationMessage()} />);

    expect(screen.getByRole('heading', { name: 'In plain words' })).toBeInTheDocument();
    expect(
      screen.getByText('The speaker says courts give phone records less protection than the contents of calls.'),
    ).toBeInTheDocument();
  });

  it("shows why it matters under a 'Why it matters here' heading", () => {
    render(<UnpackExplanationMessage message={makeExplanationMessage()} />);

    expect(screen.getByRole('heading', { name: 'Why it matters here' })).toBeInTheDocument();
    expect(screen.getByText('This is why the talk focuses on records rather than wiretaps.')).toBeInTheDocument();
  });

  it('shows no terms section, even on a card saved while the AI answer still listed terms', () => {
    render(<UnpackExplanationMessage message={makeExplanationMessage()} />);

    expect(screen.queryByRole('heading', { name: 'Terms in this passage' })).not.toBeInTheDocument();
    expect(screen.queryByRole('term')).not.toBeInTheDocument();
    expect(screen.queryByText(/Fourth Amendment\b.*US Constitution/)).not.toBeInTheDocument();
  });

  it('adds no note about checking claims under the card', () => {
    render(<UnpackExplanationMessage message={makeExplanationMessage()} />);

    expect(screen.queryByText(/check whether the claim is correct/)).not.toBeInTheDocument();
  });

  it("cuts a long quote in the participant's request after a whole word", () => {
    const longQuote = Array.from({ length: 60 }, (_, index) => `word${index + 1}`).join(' ');
    render(<UnpackExplanationMessage message={makeExplanationMessage({ quote: longQuote })} />);
    const ask = screen.getByTestId('unpack-ask');

    expect(within(ask).getByText(`"${shortenQuote(longQuote)}"`)).toBeInTheDocument();
    expect(within(ask).queryByText(/word60/)).not.toBeInTheDocument();
  });

  it("opens the full text of a cut quote in the participant's request", async () => {
    const user = userEvent.setup();
    const longQuote = Array.from({ length: 60 }, (_, index) => `word${index + 1}`).join(' ');
    render(<UnpackExplanationMessage message={makeExplanationMessage({ quote: longQuote })} />);
    const ask = screen.getByTestId('unpack-ask');

    await user.click(within(ask).getByRole('button', { name: 'Show full quote' }));

    expect(within(ask).getByText(`"${longQuote}"`)).toBeInTheDocument();
    expect(within(ask).getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('offers no quote toggle when the quote fits', () => {
    render(<UnpackExplanationMessage message={makeExplanationMessage()} />);

    expect(within(screen.getByTestId('unpack-ask')).queryByRole('button')).not.toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<UnpackExplanationMessage message={makeExplanationMessage()} />);

    expect(await axe(container)).toHaveNoViolations();
  });

  describe('Show in transcript', () => {
    const range = { startMessageId: 'chunk-1', startOffset: 4, endMessageId: 'chunk-2', endOffset: 12 };
    const linkName = /^Said at 10:43\sAM · Show in transcript$/;

    it('turns the time into a link to the passage when the transcript can show it', async () => {
      const onShowInTranscript = jest.fn();
      render(
        <UnpackExplanationMessage message={makeExplanationMessage({ range })} onShowInTranscript={onShowInTranscript} />,
      );

      await userEvent.click(screen.getByRole('button', { name: linkName }));

      expect(onShowInTranscript).toHaveBeenCalledWith({ chunkIds: ['chunk-1', 'chunk-2'], range });
    });

    it('keeps the time as plain text when the transcript cannot show the passage', () => {
      render(<UnpackExplanationMessage message={makeExplanationMessage({ range })} />);

      expect(screen.queryByRole('button', { name: /Show in transcript/ })).not.toBeInTheDocument();
    });

    it('has no accessibility violations with the link', async () => {
      const { container } = render(
        <UnpackExplanationMessage message={makeExplanationMessage({ range })} onShowInTranscript={jest.fn()} />,
      );

      expect(await axe(container)).toHaveNoViolations();
    });
  });

  describe('Share to Group Chat', () => {
    const deferred = () => {
      let resolve!: (outcome: UnpackShareOutcome) => void;
      const promise = new Promise<UnpackShareOutcome>((r) => (resolve = r));
      return { promise, resolve };
    };

    const renderShareable = (onShare: jest.Mock, onOpenGroupChatPost = jest.fn()) =>
      render(
        <UnpackExplanationMessage
          message={makeExplanationMessage()}
          onShareToGroupChat={onShare}
          onOpenGroupChatPost={onOpenGroupChatPost}
        />,
      );

    const shareButton = () => screen.getByRole('button', { name: 'Share to Group Chat' });

    it('shows a share made earlier, without moving focus to it', () => {
      render(
        <UnpackExplanationMessage
          message={makeExplanationMessage()}
          onShareToGroupChat={jest.fn()}
          onOpenGroupChatPost={jest.fn()}
          shareOutcome={{ ok: true, status: 'sent', messageId: 'post-1' }}
        />,
      );

      expect(screen.getByRole('status')).toHaveTextContent('Shared to Group Chat');
      expect(screen.queryByRole('button', { name: 'Share to Group Chat' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'See it in Group Chat' })).not.toHaveFocus();
    });

    it('shows a share the server saved on the card, so it survives a reload', async () => {
      const user = userEvent.setup();
      const onOpenGroupChatPost = jest.fn();
      render(
        <UnpackExplanationMessage
          message={makeExplanationMessage({ groupChatShare: { status: 'sent', messageId: 'post-1' } })}
          onShareToGroupChat={jest.fn()}
          onOpenGroupChatPost={onOpenGroupChatPost}
        />,
      );

      expect(screen.getByRole('status')).toHaveTextContent('Shared to Group Chat');
      expect(screen.queryByRole('button', { name: 'Share to Group Chat' })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'See it in Group Chat' }));
      expect(onOpenGroupChatPost).toHaveBeenCalledWith('post-1');
    });

    it('shows a saved "already in Group Chat" share in the server\'s words', () => {
      render(
        <UnpackExplanationMessage
          message={makeExplanationMessage({
            groupChatShare: {
              status: 'alreadyPosted',
              messageId: 'post-0',
              text: 'Someone already shared this part of the talk.',
            },
          })}
          onShareToGroupChat={jest.fn()}
          onOpenGroupChatPost={jest.fn()}
        />,
      );

      expect(screen.getByRole('status')).toHaveTextContent('Someone already shared this part of the talk.');
    });

    it("leaves out the share button, with no explanation, when the card's passage can't be shared", () => {
      render(
        <UnpackExplanationMessage
          message={makeExplanationMessage({ sharingDisabled: true })}
          onShareToGroupChat={jest.fn()}
          onOpenGroupChatPost={jest.fn()}
        />,
      );

      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it("says sharing isn't enabled, with no link, when the card's earlier share can't be shown", () => {
      render(
        <UnpackExplanationMessage
          message={makeExplanationMessage({
            sharingDisabled: true,
            groupChatShare: {
              status: 'alreadyPosted',
              messageId: 'post-0',
              text: 'A post about this part of the talk is already in Group Chat.',
            },
          })}
          onShareToGroupChat={jest.fn()}
          onOpenGroupChatPost={jest.fn()}
        />,
      );

      expect(screen.getByText('Sharing options are not enabled for this post.')).toBeInTheDocument();
      expect(screen.queryByText('A post about this part of the talk is already in Group Chat.')).not.toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('says sharing is not enabled, in place of the button, when the server refuses the share for good', async () => {
      const user = userEvent.setup();
      renderShareable(
        jest.fn().mockResolvedValue({
          ok: false,
          reason: 'sharingDisabled',
          message: 'Sharing options are not enabled for this post.',
        }),
      );

      await user.click(shareButton());

      await waitFor(() => expect(screen.queryByRole('button', { name: 'Share to Group Chat' })).not.toBeInTheDocument());
      expect(screen.getByText('Sharing options are not enabled for this post.')).toHaveFocus();
    });

    it('still says sharing is not enabled when the card is drawn again after that refusal', () => {
      render(
        <UnpackExplanationMessage
          message={makeExplanationMessage()}
          onShareToGroupChat={jest.fn()}
          shareOutcome={{ ok: false, reason: 'sharingDisabled' }}
        />,
      );

      expect(screen.getByText('Sharing options are not enabled for this post.')).toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it("shows the server's own words for the Group Chat time limit", async () => {
      const user = userEvent.setup();
      renderShareable(
        jest.fn().mockResolvedValue({
          ok: false,
          reason: 'groupChatRateLimited',
          message: 'You can post to Group Chat once every 3 minutes.',
        }),
      );

      await user.click(shareButton());

      expect(await screen.findByRole('alert')).toHaveTextContent('You can post to Group Chat once every 3 minutes.');
    });

    it("says it's already in Group Chat in the server's words", () => {
      render(
        <UnpackExplanationMessage
          message={makeExplanationMessage()}
          onShareToGroupChat={jest.fn()}
          onOpenGroupChatPost={jest.fn()}
          shareOutcome={{
            ok: true,
            status: 'alreadyPosted',
            messageId: 'post-0',
            text: 'Someone already shared this part of the talk.',
          }}
        />,
      );

      expect(screen.getByRole('status')).toHaveTextContent('Someone already shared this part of the talk.');
    });

    it('shows a refusal from earlier', () => {
      render(
        <UnpackExplanationMessage
          message={makeExplanationMessage()}
          onShareToGroupChat={jest.fn()}
          shareOutcome={{ ok: false, reason: 'noGroupChat' }}
        />,
      );

      expect(screen.getByRole('alert')).toHaveTextContent('This event has no Group Chat to share to.');
      expect(shareButton()).toHaveAttribute('aria-disabled', 'true');
    });

    it("says the share posts under the participant's pseudonym", () => {
      render(
        <UnpackExplanationMessage
          message={makeExplanationMessage()}
          onShareToGroupChat={jest.fn()}
          pseudonym="Showy Alastor"
        />,
      );

      expect(shareButton()).toHaveAccessibleDescription('Posts it in Group Chat as Showy Alastor.');
    });

    it('still explains the share before the pseudonym has loaded', () => {
      renderShareable(jest.fn());

      expect(shareButton()).toHaveAccessibleDescription('Posts it in Group Chat under your pseudonym.');
    });

    it('leaves the button out when sharing is not offered', () => {
      render(<UnpackExplanationMessage message={makeExplanationMessage()} />);

      expect(screen.queryByRole('button', { name: 'Share to Group Chat' })).not.toBeInTheDocument();
    });

    it('shares this card by its message ID, once, while the first share is in flight', async () => {
      const user = userEvent.setup();
      const pending = deferred();
      const onShare = jest.fn(() => pending.promise);
      renderShareable(onShare);

      await user.click(shareButton());
      await user.click(shareButton());

      expect(onShare).toHaveBeenCalledTimes(1);
      expect(onShare).toHaveBeenCalledWith('msg-1');
      expect(shareButton()).toHaveAttribute('aria-disabled', 'true');
      expect(shareButton()).toHaveAccessibleDescription('Sharing…');
    });

    it('confirms the post and moves focus to a way to see it', async () => {
      const user = userEvent.setup();
      const onOpenGroupChatPost = jest.fn();
      renderShareable(jest.fn().mockResolvedValue({ ok: true, status: 'sent', messageId: 'post-1' }), onOpenGroupChatPost);

      await user.click(shareButton());

      expect(await screen.findByText('Shared to Group Chat.')).toBeInTheDocument();
      const seeIt = screen.getByRole('button', { name: 'See it in Group Chat' });
      await waitFor(() => expect(seeIt).toHaveFocus());
      expect(seeIt).toHaveAccessibleDescription('Shared to Group Chat.');
      await user.click(seeIt);
      expect(onOpenGroupChatPost).toHaveBeenCalledWith('post-1');
    });

    it('links to the existing post when Group Chat already explains the passage', async () => {
      const user = userEvent.setup();
      const onOpenGroupChatPost = jest.fn();
      renderShareable(
        jest.fn().mockResolvedValue({ ok: true, status: 'alreadyPosted', messageId: 'post-0' }),
        onOpenGroupChatPost,
      );

      await user.click(shareButton());

      await user.click(await screen.findByRole('button', { name: 'See it in Group Chat' }));
      expect(onOpenGroupChatPost).toHaveBeenCalledWith('post-0');
    });

    it.each([
      ['groupChatRateLimited', "You've shared to Group Chat recently. Wait a few minutes, then try again."],
      ['noGroupChat', 'This event has no Group Chat to share to.'],
      ['cardNotFound', 'This explanation is no longer available to share.'],
      ['eventLocked', "This event is locked, so Berkie can't post to Group Chat."],
      ['chunkNotInTranscript', "This passage is no longer in the transcript, so it can't be shared."],
      ['eventNotStarted', 'You can share to Group Chat once the event starts.'],
      ['eventEnded', "This event has ended, so you can't share to Group Chat anymore."],
      ['unpackFailed', 'Someone else is sharing this passage right now. Try again in a moment.'],
      ['wrongPasscode', "This page's link has changed. Reload the page, then try again."],
      [undefined, 'Something went wrong. Try again.'],
    ])('explains a %s refusal by its reason', async (reason, message) => {
      const user = userEvent.setup();
      renderShareable(jest.fn().mockResolvedValue({ ok: false, reason }));

      await user.click(shareButton());

      expect(await screen.findByRole('alert')).toHaveTextContent(message);
    });

    it.each(['groupChatRateLimited', 'eventNotStarted', 'unpackFailed'])(
      'lets the participant try again after a %s refusal, which may pass',
      async (reason) => {
        const user = userEvent.setup();
        const onShare = jest
          .fn()
          .mockResolvedValueOnce({ ok: false, reason })
          .mockResolvedValueOnce({ ok: true, status: 'sent', messageId: 'post-1' });
        renderShareable(onShare);

        await user.click(shareButton());
        await screen.findByRole('alert');
        await user.click(shareButton());

        expect(await screen.findByText('Shared to Group Chat.')).toBeInTheDocument();
      },
    );

    it.each(['noGroupChat', 'eventEnded'])('stops offering the share after a %s refusal', async (reason) => {
      const user = userEvent.setup();
      const onShare = jest.fn().mockResolvedValue({ ok: false, reason });
      renderShareable(onShare);

      await user.click(shareButton());
      await screen.findByRole('alert');
      await user.click(shareButton());

      expect(shareButton()).toHaveAttribute('aria-disabled', 'true');
      expect(onShare).toHaveBeenCalledTimes(1);
    });

    it('has no accessibility violations after sharing', async () => {
      const user = userEvent.setup();
      const { container } = renderShareable(jest.fn().mockResolvedValue({ ok: true, status: 'sent', messageId: 'post-1' }));

      expect(await axe(container)).toHaveNoViolations();
      await user.click(shareButton());
      await screen.findByText('Shared to Group Chat.');

      expect(await axe(container)).toHaveNoViolations();
    });
  });
  describe('visual', () => {
    const drawnVisual: PseudonymousMessage = {
      id: 'visual-1',
      pseudonym: 'Berkie',
      pseudonymId: 'agent-1',
      createdAt: '2025-10-17T10:44:20Z',
      bodyType: 'multimodal',
      body: {
        type: 'unpack_visual',
        sourceMessage: 'msg-1',
        status: 'drawn',
        media: [{ type: 'image', data: 'aW1hZ2U=', mimeType: 'image/png' }],
        altText: 'A timeline of court rulings on phone records',
        text: 'Visual for the explanation above: A timeline of court rulings on phone records',
      },
      channels: ['direct-user-1-agent-1'],
      conversation: 'conv-1',
      fromAgent: true,
      pause: false,
      visible: true,
      upVotes: [],
      downVotes: [],
    };
    const failedVisual: PseudonymousMessage = {
      ...drawnVisual,
      body: {
        type: 'unpack_visual',
        sourceMessage: 'msg-1',
        status: 'failed',
        text: "The assistant couldn't draw a visual for the explanation above.",
      },
    };
    const justPosted = () => ({ ...makeExplanationMessage({ expectsVisual: true }), createdAt: new Date().toISOString() });

    it('shows no visual when the card expects none', () => {
      render(<UnpackExplanationMessage message={makeExplanationMessage()} visual={drawnVisual} />);

      expect(screen.queryByRole('img')).not.toBeInTheDocument();
      expect(screen.queryByText(/drawing a visual/)).not.toBeInTheDocument();
    });

    it('says the visual is being drawn until it arrives', () => {
      render(<UnpackExplanationMessage message={justPosted()} />);

      expect(screen.getByRole('status')).toHaveTextContent('Berkie is drawing a visual…');
    });

    it('shows the drawn image with its alt text and no caption, between the plain words and why it matters', () => {
      render(<UnpackExplanationMessage message={justPosted()} visual={drawnVisual} />);

      const image = screen.getByRole('img', { name: 'A timeline of court rulings on phone records' });
      expect(image).toHaveAttribute('src', 'data:image/png;base64,aW1hZ2U=');
      expect(screen.getByText('Visual by Berkie')).toBeInTheDocument();
      const plainWords = screen.getByRole('heading', { name: 'In plain words' });
      const whyItMatters = screen.getByRole('heading', { name: 'Why it matters here' });
      expect(plainWords.compareDocumentPosition(image)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(image.compareDocumentPosition(whyItMatters)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(screen.queryByText(/drawing a visual/)).not.toBeInTheDocument();
    });

    it('opens the image full size from the keyboard', async () => {
      const user = userEvent.setup();
      const onImageClick = jest.fn();
      render(<UnpackExplanationMessage message={justPosted()} visual={drawnVisual} onImageClick={onImageClick} />);

      screen.getByRole('button', { name: /A timeline of court rulings on phone records/ }).focus();
      await user.keyboard('{Enter}');

      expect(onImageClick).toHaveBeenCalledWith('data:image/png;base64,aW1hZ2U=', 'image/png');
    });

    it("says the visual couldn't be drawn when drawing failed", () => {
      render(<UnpackExplanationMessage message={justPosted()} visual={failedVisual} />);

      expect(screen.getByText("Berkie couldn't draw a visual this time.")).toBeInTheDocument();
      expect(screen.queryByRole('img')).not.toBeInTheDocument();
    });

    it('stops saying it is drawing once the visual is long overdue', () => {
      jest.useFakeTimers();
      try {
        render(<UnpackExplanationMessage message={justPosted()} />);
        expect(screen.getByRole('status')).toHaveTextContent('Berkie is drawing a visual…');

        act(() => {
          jest.advanceTimersByTime(UNPACK_VISUAL_GIVE_UP_MS);
        });

        expect(screen.getByText("Berkie couldn't draw a visual this time.")).toBeInTheDocument();
        expect(screen.queryByText(/drawing a visual/)).not.toBeInTheDocument();
      } finally {
        jest.useRealTimers();
      }
    });

    it('shows a card loaded long after it was posted, still without a visual, as failed', () => {
      render(<UnpackExplanationMessage message={makeExplanationMessage({ expectsVisual: true })} />);

      expect(screen.getByText("Berkie couldn't draw a visual this time.")).toBeInTheDocument();
    });

    it.each([
      ['drawing', undefined],
      ['drawn', drawnVisual],
      ['failed', failedVisual],
    ])('has no accessibility violations while %s', async (_state, visual) => {
      const { container } = render(
        <UnpackExplanationMessage message={justPosted()} visual={visual} onImageClick={jest.fn()} />,
      );

      expect(await axe(container)).toHaveNoViolations();
    });
  });
});
