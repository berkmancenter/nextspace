import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'jest-axe';
import { GroupChatUnpackCard } from '../../../components/messages/GroupChatUnpackCard';
import { shortenQuote } from '../../../utils/unpackPassage';
import { PseudonymousMessage, UnpackExplanation } from '../../../types.internal';

const explanation: UnpackExplanation = {
  type: 'unpack_explanation',
  mode: 'passage',
  destination: 'groupChat',
  chunkIds: ['chunk-1'],
  // Built from local time so the "Said at" assertion holds in any time zone.
  passage: { start: new Date(2025, 9, 17, 10, 43, 5).toISOString(), end: new Date(2025, 9, 17, 10, 43, 40).toISOString() },
  quote: 'Precedential weight concentrates in a few circuits, then decays under what we call doctrinal half-life.',
  whatTheyreSaying: "Most of a ruling's influence comes from a few appeals courts, and it fades at a steady rate.",
  whyItMatters: 'It explains why lower courts lean on a small set of rulings.',
  headline: 'What the speaker meant by "doctrinal half-life"',
  footer: 'Showy Alastor shared this explanation from Berkie.',
  text: 'Plain-text copy of the explanation.',
};

const makeMessage = (bodyOverrides: Partial<UnpackExplanation> = {}): PseudonymousMessage => ({
  id: 'post-1',
  pseudonym: 'Showy Alastor',
  pseudonymId: 'participant-1',
  createdAt: '2025-10-17T10:44:00Z',
  body: { ...explanation, ...bodyOverrides },
  bodyType: 'json',
  channels: ['chat'],
  conversation: 'conv-1',
  fromAgent: false,
  pause: false,
  visible: true,
  upVotes: [],
  downVotes: [],
});

describe('GroupChatUnpackCard', () => {
  it("says it is the assistant's explanation, shared by the participant named above it", () => {
    render(<GroupChatUnpackCard message={makeMessage()} />);

    expect(screen.getByRole('article', { name: /^Shared Berkie's explanation/ })).toBeInTheDocument();
  });

  it('names each card by when its passage was said, so cards in a list sound different', () => {
    const laterStart = new Date(2025, 9, 17, 11, 2, 0).toISOString();
    render(
      <>
        <GroupChatUnpackCard message={makeMessage()} />
        <GroupChatUnpackCard
          message={{ ...makeMessage({ passage: { start: laterStart, end: laterStart } }), id: 'post-2' }}
        />
      </>,
    );

    expect(screen.getByRole('article', { name: /^Shared Berkie's explanation Said at 10:43\sAM$/ })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: /^Shared Berkie's explanation Said at 11:02\sAM$/ })).toBeInTheDocument();
  });

  it('says when the passage was said', () => {
    render(<GroupChatUnpackCard message={makeMessage()} />);

    expect(screen.getByText(/^Said at 10:43\sAM$/)).toBeInTheDocument();
  });

  it('leaves out the AI-written headline', () => {
    render(<GroupChatUnpackCard message={makeMessage()} />);

    expect(screen.queryByText(explanation.headline!)).not.toBeInTheDocument();
    expect(screen.queryByText('Unpacking a moment from the talk')).not.toBeInTheDocument();
  });

  it('shows the quote, the explanation in plain words and why it matters here, all open', () => {
    render(<GroupChatUnpackCard message={makeMessage()} />);

    expect(screen.getByText(`"${explanation.quote}"`)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'In plain words' })).toBeVisible();
    expect(screen.getByText(explanation.whatTheyreSaying)).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Why it matters here' })).toBeVisible();
    expect(screen.getByText(explanation.whyItMatters)).toBeVisible();
    expect(document.querySelector('details')).toBeNull();
  });

  it('puts its section headings one level below the Group Chat title, which is an h2', () => {
    render(<GroupChatUnpackCard message={makeMessage()} />);

    expect(screen.getByRole('heading', { level: 3, name: 'In plain words' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Why it matters here' })).toBeInTheDocument();
  });

  it('cuts a long quote after a whole word', () => {
    const longQuote = Array.from({ length: 60 }, (_, index) => `word${index + 1}`).join(' ');
    render(<GroupChatUnpackCard message={makeMessage({ quote: longQuote })} />);

    expect(screen.getByText(`"${shortenQuote(longQuote)}"`)).toBeInTheDocument();
    expect(screen.queryByText(/word60/)).not.toBeInTheDocument();
  });

  it('opens and closes the full text of a cut quote', async () => {
    const user = userEvent.setup();
    const longQuote = Array.from({ length: 60 }, (_, index) => `word${index + 1}`).join(' ');
    render(<GroupChatUnpackCard message={makeMessage({ quote: longQuote })} />);
    const toggle = screen.getByRole('button', { name: 'Show full quote' });

    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await user.click(toggle);

    expect(screen.getByText(`"${longQuote}"`)).toBeInTheDocument();
    expect(toggle).toHaveAccessibleName('Show less');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(toggle);

    expect(screen.getByText(`"${shortenQuote(longQuote)}"`)).toBeInTheDocument();
  });

  it('has no accessibility violations with a cut quote opened', async () => {
    const user = userEvent.setup();
    const longQuote = Array.from({ length: 60 }, (_, index) => `word${index + 1}`).join(' ');
    const { container } = render(<GroupChatUnpackCard message={makeMessage({ quote: longQuote })} />);

    await user.click(screen.getByRole('button', { name: 'Show full quote' }));

    expect(await axe(container)).toHaveNoViolations();
  });

  it('offers no buttons when the quote fits', () => {
    render(<GroupChatUnpackCard message={makeMessage()} />);

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('leaves out the footer the server adds for chat platforms that show plain text', () => {
    render(<GroupChatUnpackCard message={makeMessage()} />);

    expect(screen.queryByText(explanation.footer!)).not.toBeInTheDocument();
  });

  it('can be found and focused by its message ID, for links from Private Chat', () => {
    render(<GroupChatUnpackCard message={makeMessage()} />);
    const card = document.getElementById('group-chat-message-post-1');

    expect(card).toBe(screen.getByRole('article'));
    expect(card).toHaveAttribute('tabindex', '-1');
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<GroupChatUnpackCard message={makeMessage()} />);

    expect(await axe(container)).toHaveNoViolations();
  });

  describe("the assistant's own post, once several people asked", () => {
    const automaticFooter =
      "Posted automatically because several people asked about this passage. Their names aren't shown.";
    const automaticPost = () => ({
      ...makeMessage({ askCount: 3, footer: automaticFooter }),
      pseudonym: 'Berkie',
      fromAgent: true,
    });

    it('says how many people asked, instead of who shared it', () => {
      render(<GroupChatUnpackCard message={automaticPost()} />);

      expect(screen.getByRole('article', { name: /^3 people asked Berkie to unpack this Said at/ })).toBeInTheDocument();
      expect(screen.queryByText(/^Shared Berkie's explanation/)).not.toBeInTheDocument();
    });

    it("shows the footer saying why it was posted and that nobody's name is shown", () => {
      render(<GroupChatUnpackCard message={automaticPost()} />);

      expect(screen.getByText(automaticFooter)).toBeVisible();
    });

    it('has no accessibility violations', async () => {
      const { container } = render(<GroupChatUnpackCard message={automaticPost()} />);

      expect(await axe(container)).toHaveNoViolations();
    });
  });
  describe('visual', () => {
    const visual: PseudonymousMessage = {
      id: 'visual-1',
      pseudonym: 'Berkie',
      pseudonymId: 'agent-1',
      createdAt: '2025-10-17T10:44:20Z',
      bodyType: 'multimodal',
      body: {
        type: 'unpack_visual',
        sourceMessage: 'post-1',
        status: 'drawn',
        media: [{ type: 'image', data: 'aW1hZ2U=', mimeType: 'image/png' }],
        altText: 'A curve of rulings losing influence over time',
        text: 'Visual for the explanation above: A curve of rulings losing influence over time',
      },
      channels: ['chat'],
      conversation: 'conv-1',
      fromAgent: true,
      pause: false,
      visible: true,
      upVotes: [],
      downVotes: [],
    };
    const seeAVisual = () => screen.getByRole('button', { name: 'See a visual' });

    it('offers no visual when the post expects none', () => {
      render(<GroupChatUnpackCard message={makeMessage()} visual={visual} />);

      expect(screen.queryByRole('button', { name: 'See a visual' })).not.toBeInTheDocument();
    });

    it('keeps the visual closed until asked, between the plain words and why it matters', () => {
      render(<GroupChatUnpackCard message={makeMessage({ expectsVisual: true })} visual={visual} />);

      expect(seeAVisual()).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('img')).not.toBeInTheDocument();
      const plainWords = screen.getByRole('heading', { name: 'In plain words' });
      const whyItMatters = screen.getByRole('heading', { name: 'Why it matters here' });
      expect(plainWords.compareDocumentPosition(seeAVisual())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(seeAVisual().compareDocumentPosition(whyItMatters)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('opens the image in place and closes it again', async () => {
      const user = userEvent.setup();
      render(<GroupChatUnpackCard message={makeMessage({ expectsVisual: true })} visual={visual} />);

      await user.click(seeAVisual());

      expect(seeAVisual()).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByRole('img', { name: 'A curve of rulings losing influence over time' })).toBeInTheDocument();

      await user.click(seeAVisual());

      expect(seeAVisual()).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('img')).not.toBeInTheDocument();
    });

    it('opens the image full size and closes it again', async () => {
      const user = userEvent.setup();
      render(<GroupChatUnpackCard message={makeMessage({ expectsVisual: true })} visual={visual} />);
      await user.click(seeAVisual());

      await user.click(screen.getByRole('button', { name: /A curve of rulings losing influence over time/ }));

      const viewer = screen.getByRole('dialog');
      expect(viewer).toBeInTheDocument();

      await user.click(within(viewer).getByRole('button', { name: 'Close lightbox' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('says the visual is still being drawn when opened before it arrives', async () => {
      const user = userEvent.setup();
      const justPosted = { ...makeMessage({ expectsVisual: true }), createdAt: new Date().toISOString() };
      render(<GroupChatUnpackCard message={justPosted} />);

      await user.click(seeAVisual());

      expect(screen.getByRole('status')).toHaveTextContent('Berkie is drawing a visual…');
    });

    it('has no accessibility violations with the visual open', async () => {
      const user = userEvent.setup();
      const { container } = render(<GroupChatUnpackCard message={makeMessage({ expectsVisual: true })} visual={visual} />);

      await user.click(seeAVisual());

      expect(await axe(container)).toHaveNoViolations();
    });
  });
});
