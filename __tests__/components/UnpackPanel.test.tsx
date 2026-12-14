import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'jest-axe';
import { UnpackPanel } from '../../components/UnpackPanel';
import { SendData } from '../../utils';
import { formatTimeRange } from '../../utils/catchUp';
import { TranscriptChunkText, UnpackSelection } from '../../types.internal';
import { ConversationTypeProvider } from '../../context/ConversationTypeContext';
import { trackConversationEvent } from '../../utils/analytics';

jest.mock('../../utils', () => ({
  SendData: jest.fn(),
  Api: { get: jest.fn(() => ({ getAccessToken: jest.fn(() => 'token') })) },
}));

jest.mock('../../utils/analytics', () => ({
  trackConversationEvent: jest.fn(),
}));

const mockSendData = SendData as jest.Mock;
const mockTrackConversationEvent = trackConversationEvent as jest.Mock;

const chunks: TranscriptChunkText[] = [
  {
    id: 'c1',
    text: "The citation graph isn't scale-free. Precedential weight concentrates in a few circuits, then decays.",
    createdAt: '2025-10-17T10:43:00Z',
  },
  { id: 'c2', text: 'And that has real consequences for lower courts.', createdAt: '2025-10-17T10:44:05Z' },
  { id: 'c3', text: 'Which is the part nobody budgets for.', createdAt: '2025-10-17T10:44:30Z' },
];
const text = chunks[0].text;
const selection: UnpackSelection = {
  startMessageId: 'c1',
  startOffset: text.indexOf('weight'),
  endMessageId: 'c1',
  endOffset: text.indexOf('few'),
};
const widenedRange = {
  startMessageId: 'c1',
  startOffset: text.indexOf('Precedential'),
  endMessageId: 'c1',
  endOffset: text.length,
};
const wholeChunks = (from: string, to: string): UnpackSelection => ({
  startMessageId: from,
  startOffset: 0,
  endMessageId: to,
  endOffset: chunks.find(({ id }) => id === to)!.text.length,
});

const preview = {
  askId: 'ask-1',
  explanation: {
    range: widenedRange,
    chunkIds: ['c1'],
    passage: { start: '2025-10-17T10:43:00Z', end: '2025-10-17T10:43:10Z' },
    quote: 'Precedential weight concentrates in a few circuits, then decays.',
    whatTheyreSaying:
      "A ruling's influence mostly comes from a few appeals courts. It fades at a steady rate. The speaker calls that rate doctrinal half-life.",
    whyItMatters: 'Lower courts lean on fewer precedents.',
    headline: 'Doctrinal half-life',
    visual: null,
  },
  askCounts: [{ chunkId: 'c1', count: 0, youAsked: false }],
};
const opening = "A ruling's influence mostly comes from a few appeals courts. It fades at a steady rate.…";

const respond = ({
  previewResponse = preview as unknown,
  sendResponse = { askId: 'ask-1', status: 'sent' } as unknown,
} = {}) =>
  mockSendData.mockImplementation((url: string) =>
    Promise.resolve(url.endsWith('/preview') ? previewResponse : sendResponse),
  );

const neverAnswerPreview = (sendResponse: unknown = { askId: 'ask-1', status: 'sent' }) =>
  mockSendData.mockImplementation((url: string) =>
    url.endsWith('/preview') ? new Promise(() => {}) : Promise.resolve(sendResponse),
  );

const holdSend = () => {
  let finishSending: (value: unknown) => void = () => {};
  mockSendData.mockImplementation((url: string) =>
    url.endsWith('/preview') ? new Promise(() => {}) : new Promise((resolve) => (finishSending = resolve)),
  );
  return () => act(async () => finishSending({ askId: 'ask-1', status: 'sent' }));
};

const passcode = 'transcript-passcode';
const sendName = 'Send full description to my Private Chat';

const previewCalls = () => mockSendData.mock.calls.filter(([url]) => url.endsWith('/preview'));
const sendCalls = () => mockSendData.mock.calls.filter(([url]) => url.endsWith('/send'));

function renderPanel(props: Partial<React.ComponentProps<typeof UnpackPanel>> = {}) {
  const handlers = { onClose: jest.fn(), onSent: jest.fn() };
  const tree = (overrides: Partial<React.ComponentProps<typeof UnpackPanel>> = {}) => (
    <div data-testid="transcript-body" style={{ display: 'flex', flexDirection: 'column' }}>
      <UnpackPanel
        conversationId="conv-1"
        transcriptPasscode={passcode}
        selection={selection}
        chunks={chunks}
        confirmIn="panel"
        {...handlers}
        {...props}
        {...overrides}
      />
    </div>
  );
  const utils = render(tree());
  const rerenderPanel = (overrides: Partial<React.ComponentProps<typeof UnpackPanel>>) => utils.rerender(tree(overrides));
  return { ...utils, ...handlers, rerenderPanel };
}

const sendFromPanel = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: sendName }));

describe('UnpackPanel', () => {
  beforeEach(() => {
    mockSendData.mockReset();
    mockTrackConversationEvent.mockClear();
  });

  describe('the preview', () => {
    it('opens with focus on it, saying Berkie is reading the passage', () => {
      neverAnswerPreview();
      renderPanel();

      const panel = screen.getByRole('region', { name: 'Unpack this with Berkie' });
      expect(panel).toHaveFocus();
      expect(screen.getByText("Berkie's explanation · Preview")).toBeInTheDocument();
      expect(screen.getByText('Berkie is reading this')).toBeInTheDocument();
      expect(screen.getByTestId('unpack-loading-dots')).toHaveAttribute('aria-hidden', 'true');
    });

    it('asks for a preview of the passage widened to whole sentences', async () => {
      respond();
      renderPanel();

      await waitFor(() => expect(previewCalls()).toHaveLength(1));
      expect(previewCalls()[0][0]).toBe('unpack/conv-1/preview');
      expect(JSON.parse(previewCalls()[0][3].body)).toEqual({ ...widenedRange, transcriptPasscode: passcode });
    });

    it("shows the opening of Berkie's explanation, with no quote or list of what else it covers", async () => {
      respond();
      renderPanel();

      expect(await screen.findByText(opening)).toBeInTheDocument();
      expect(screen.queryByTestId('unpack-loading-dots')).not.toBeInTheDocument();
      expect(screen.queryByText(/also covers/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Precedential weight/)).not.toBeInTheDocument();
    });

    it('says how many passages it covers and when they were said, for two passages', () => {
      neverAnswerPreview();
      renderPanel({ selection: wholeChunks('c1', 'c2') });

      // Intl puts a narrow no-break space before AM and PM, which the text matcher reads as a plain space.
      const times = formatTimeRange(new Date(chunks[0].createdAt!), new Date(chunks[1].createdAt!)).replace(/\s/g, ' ');
      expect(screen.getByText(`2 passages · ${times}`)).toBeInTheDocument();
    });

    it('takes focus again when it moves to another passage that asks for it', () => {
      neverAnswerPreview();
      const { rerenderPanel } = renderPanel();
      act(() => (document.activeElement as HTMLElement).blur());

      rerenderPanel({ selection: wholeChunks('c2', 'c2') });

      expect(screen.getByRole('region', { name: 'Unpack this with Berkie' })).toHaveFocus();
    });

    it('leaves focus where it is when the next passage does not ask for it', () => {
      neverAnswerPreview();
      const { rerenderPanel } = renderPanel();
      act(() => (document.activeElement as HTMLElement).blur());

      rerenderPanel({ selection: wholeChunks('c2', 'c2'), focusOnOpen: false });

      expect(document.body).toHaveFocus();
    });

    it('leaves out the passage count for one passage', () => {
      neverAnswerPreview();
      renderPanel();

      expect(screen.queryByText(/passages ·/)).not.toBeInTheDocument();
    });

    it('explains the passage limit instead of asking for a preview when the highlight covers too many passages', async () => {
      respond();
      renderPanel({ selection: wholeChunks('c1', 'c3') });

      expect(screen.getByText('Berkie can unpack up to 2 passages at a time.')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Unpack these first, then pick the next ones. Or ask Berkie about any part of the talk in your Private Chat.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: sendName })).not.toBeInTheDocument();
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(previewCalls()).toHaveLength(0);
    });

    it('asks for a shorter passage instead of a preview when the selection is too long', async () => {
      respond();
      const longText = `${'word '.repeat(450).trim()}.`;
      renderPanel({
        chunks: [{ id: 'long', text: longText }],
        selection: { startMessageId: 'long', startOffset: 0, endMessageId: 'long', endOffset: 20 },
      });

      expect(screen.getByText('Select a shorter passage.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: sendName })).toHaveAttribute('aria-disabled', 'true');
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(previewCalls()).toHaveLength(0);
    });

    it('offers to try again when Berkie could not write the explanation, and keeps focus in the panel', async () => {
      mockSendData.mockResolvedValueOnce({ error: true, status: 503, reason: 'unpackFailed' });
      mockSendData.mockResolvedValueOnce(preview);
      const user = userEvent.setup();
      renderPanel();

      expect(await screen.findByText("Berkie couldn't unpack this just now.")).toBeInTheDocument();
      expect(screen.getByRole('button', { name: sendName })).not.toHaveAttribute('aria-disabled', 'true');
      await user.click(screen.getByRole('button', { name: 'Try again' }));

      expect(await screen.findByText(opening)).toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Unpack this with Berkie' })).toContainElement(
        document.activeElement as HTMLElement,
      );
    });

    it("names the event's assistant", () => {
      neverAnswerPreview();
      render(
        <ConversationTypeProvider initialBotName="Juniper">
          <UnpackPanel
            conversationId="conv-1"
            selection={selection}
            chunks={chunks}
            confirmIn="panel"
            onClose={jest.fn()}
            onSent={jest.fn()}
          />
        </ConversationTypeProvider>,
      );

      expect(screen.getByRole('region', { name: 'Unpack this with Juniper' })).toBeInTheDocument();
    });
  });

  describe('sending', () => {
    it('sends the full description to Private Chat before the preview arrives', async () => {
      neverAnswerPreview();
      const user = userEvent.setup();
      const { onSent } = renderPanel();

      await sendFromPanel(user);

      expect(sendCalls()).toEqual([
        ['unpack/conv-1/send', { ...widenedRange, transcriptPasscode: passcode, destination: 'privateChat' }, 'token'],
      ]);
      await waitFor(() => expect(onSent).toHaveBeenCalledWith('sent'));
    });

    it('says only the participant sees it', () => {
      neverAnswerPreview();
      renderPanel();

      expect(screen.getByRole('button', { name: sendName })).toHaveAccessibleDescription('Only you see it');
    });

    it('turns into a confirmation that takes focus, when Private Chat opens beside the transcript', async () => {
      neverAnswerPreview();
      const user = userEvent.setup();
      renderPanel();

      await sendFromPanel(user);

      const status = await screen.findByRole('status');
      expect(status).toHaveTextContent('Full description sent to your Private Chat');
      expect(status).toHaveTextContent("It's open on the left. Select another passage to unpack it.");
      expect(status).toHaveTextContent('This panel closes in 10 seconds.');
      await waitFor(() => expect(status).toHaveFocus());
      expect(screen.queryByRole('button', { name: sendName })).not.toBeInTheDocument();
    });

    it('says the description is on its way when Berkie is still writing it', async () => {
      neverAnswerPreview({ askId: 'ask-1', status: 'pending' });
      const user = userEvent.setup();
      const { onSent } = renderPanel();

      await sendFromPanel(user);

      const status = await screen.findByRole('status');
      expect(status).toHaveTextContent('Berkie is finishing your full description');
      expect(status).toHaveTextContent('It will appear in your Private Chat on the left.');
      expect(onSent).toHaveBeenCalledWith('pending');
    });

    it('closes instead, when Private Chat replaces the transcript on screen', async () => {
      neverAnswerPreview();
      const user = userEvent.setup();
      const { onSent, onClose } = renderPanel({ confirmIn: 'privateChat' });

      await sendFromPanel(user);

      await waitFor(() => expect(onClose).toHaveBeenCalledWith('sent'));
      expect(onSent).toHaveBeenCalledWith('sent');
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });

    it('tells the page nothing when a send finishes after the preview closed', async () => {
      const finishSending = holdSend();
      const user = userEvent.setup();
      const { onSent, onClose, unmount } = renderPanel({ confirmIn: 'privateChat' });

      await sendFromPanel(user);
      unmount();
      await finishSending();

      expect(onSent).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('leaves the next passage open when a send for the one before it finishes', async () => {
      const finishSending = holdSend();
      const user = userEvent.setup();
      const { onSent, onClose, rerenderPanel } = renderPanel({ confirmIn: 'privateChat' });

      await sendFromPanel(user);
      rerenderPanel({ selection: wholeChunks('c2', 'c2') });
      await finishSending();

      expect(onSent).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: sendName })).not.toHaveAttribute('aria-disabled', 'true');
    });

    it('keeps the confirmation area on the page before sending, so screen readers announce it', () => {
      neverAnswerPreview();
      renderPanel();

      expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });

    it('sends only once when Send is clicked twice', async () => {
      let finishSending: (value: unknown) => void = () => {};
      mockSendData.mockImplementation((url: string) =>
        url.endsWith('/preview') ? new Promise(() => {}) : new Promise((resolve) => (finishSending = resolve)),
      );
      const user = userEvent.setup();
      renderPanel();
      const send = screen.getByRole('button', { name: sendName });

      await user.click(send);
      expect(send).toHaveAttribute('aria-disabled', 'true');
      expect(send).toHaveFocus();
      await user.click(send);
      finishSending({ askId: 'ask-1', status: 'sent' });

      expect(await screen.findByText('Full description sent to your Private Chat')).toBeInTheDocument();
      expect(sendCalls()).toHaveLength(1);
    });

    it('explains a refused send and blocks sending again when it cannot work', async () => {
      neverAnswerPreview({ error: true, status: 409, reason: 'noPrivateChat' });
      const user = userEvent.setup();
      const { onSent } = renderPanel();

      await sendFromPanel(user);

      expect(
        await screen.findByText("Berkie couldn't find your Private Chat. Reload the page, then try again."),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: sendName })).toHaveAttribute('aria-disabled', 'true');
      expect(onSent).not.toHaveBeenCalled();
    });

    it('lets the participant send again after a rate limit', async () => {
      neverAnswerPreview({ error: true, status: 429, reason: 'rateLimited' });
      const user = userEvent.setup();
      renderPanel();

      await sendFromPanel(user);
      await screen.findByText("You've asked about a lot of passages this minute. Wait a moment, then try again.");
      await sendFromPanel(user);

      expect(sendCalls()).toHaveLength(2);
    });
  });

  describe('the confirmation', () => {
    const sendAndConfirm = async () => {
      neverAnswerPreview();
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      const rendered = renderPanel();
      await sendFromPanel(user);
      await screen.findByText('Full description sent to your Private Chat');
      return { ...rendered, user };
    };

    afterEach(() => jest.useRealTimers());

    it('closes by itself after 10 seconds', async () => {
      jest.useFakeTimers();
      const { onClose } = await sendAndConfirm();

      act(() => jest.advanceTimersByTime(9000));
      expect(onClose).not.toHaveBeenCalled();
      act(() => jest.advanceTimersByTime(1000));

      expect(onClose).toHaveBeenCalledWith('timedOut');
    });

    it('fills its countdown bar from left to right as the time runs out', async () => {
      jest.useFakeTimers();
      await sendAndConfirm();
      const filled = () => parseFloat(screen.getByTestId('auto-close-progress').style.width);

      expect(filled()).toBeCloseTo(0);
      act(() => jest.advanceTimersByTime(3000));

      expect(filled()).toBeCloseTo(30);
    });

    it('closes from its close button', async () => {
      const { onClose, user } = await sendAndConfirm();

      await user.click(screen.getByRole('button', { name: 'Close and restore the full transcript' }));

      expect(onClose).toHaveBeenCalledWith('closeButton');
    });

    it('has no accessibility violations', async () => {
      const { container } = await sendAndConfirm();

      expect(await axe(container)).toHaveNoViolations();
    });
  });

  describe('how many others asked', () => {
    const respondWithCounts = (askCounts: unknown[], extra: Record<string, unknown> = {}) =>
      respond({ previewResponse: { ...preview, ...extra, askCounts } });

    it('shows nothing when nobody else asked', async () => {
      respondWithCounts([{ chunkId: 'c1', count: 1, youAsked: true }]);
      renderPanel();
      await screen.findByText(opening);

      expect(screen.queryByText(/asked$/)).not.toBeInTheDocument();
    });

    it('shows how many others asked about the passage, leaving the participant out', async () => {
      respondWithCounts([{ chunkId: 'c1', count: 3, youAsked: true }]);
      renderPanel();

      expect(await screen.findByText('2 others asked')).toBeInTheDocument();
    });

    it('goes up live as more people send', async () => {
      respondWithCounts([{ chunkId: 'c1', count: 1, youAsked: false }]);
      const { rerenderPanel } = renderPanel({ askCounts: {} });
      expect(await screen.findByText('1 other asked')).toBeInTheDocument();

      rerenderPanel({ askCounts: { c1: 2, c2: 5 } });

      expect(screen.getByText('2 others asked')).toBeInTheDocument();
    });

    it('counts the busier chunk of a passage that spans two', async () => {
      respondWithCounts(
        [
          { chunkId: 'c1', count: 1, youAsked: false },
          { chunkId: 'c2', count: 4, youAsked: true },
        ],
        { explanation: { ...preview.explanation, range: wholeChunks('c1', 'c2'), chunkIds: ['c1', 'c2'] } },
      );
      renderPanel({ selection: wholeChunks('c1', 'c2') });

      expect(await screen.findByText('3 others asked')).toBeInTheDocument();
    });

    it("leaves out the participant's own ask when its card posts after the preview", async () => {
      respondWithCounts([{ chunkId: 'c1', count: 0, youAsked: false }]);
      const { rerenderPanel } = renderPanel();
      await screen.findByText(opening);

      rerenderPanel({ askCounts: { c1: 1 }, ownAskChunkIds: ['c1'] });

      expect(screen.queryByText(/asked$/)).not.toBeInTheDocument();
    });

    it('still shows the preview when the server sends no counts', async () => {
      respondWithCounts(undefined as unknown as unknown[]);
      renderPanel();

      expect(await screen.findByText(opening)).toBeInTheDocument();
      expect(screen.queryByText(/asked$/)).not.toBeInTheDocument();
    });

    it("isn't shown for a passage the participant already sent", async () => {
      const sentToPrivateChat = { messageId: 'card-1', sentAt: new Date(2025, 9, 17, 10, 52).toISOString() };
      respondWithCounts([{ chunkId: 'c1', count: 3, youAsked: true }], { sentToPrivateChat });
      renderPanel({ onViewInPrivateChat: jest.fn() });
      await screen.findByRole('heading', { name: 'You already unpacked this' });

      expect(screen.queryByText(/asked$/)).not.toBeInTheDocument();
    });

    it('stays out of the panel name, and has no accessibility violations', async () => {
      respondWithCounts([{ chunkId: 'c1', count: 2, youAsked: false }]);
      const { container } = renderPanel();
      await screen.findByText('2 others asked');

      expect(screen.getByRole('region', { name: 'Unpack this with Berkie' })).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();
    });
  });

  describe('a passage already in Private Chat', () => {
    // Built from local time so the time assertion holds in any time zone.
    const sentToPrivateChat = { messageId: 'card-1', sentAt: new Date(2025, 9, 17, 10, 52).toISOString() };
    const respondAlreadySent = () => respond({ previewResponse: { ...preview, sentToPrivateChat } });

    it('says the participant already unpacked it, and when', async () => {
      respondAlreadySent();
      renderPanel({ onViewInPrivateChat: jest.fn() });

      expect(await screen.findByRole('heading', { name: 'You already unpacked this' })).toBeInTheDocument();
      expect(screen.getByText(/^at 10:52\sAM$/)).toBeInTheDocument();
      expect(screen.getByText('In your Private Chat')).toBeInTheDocument();
      expect(screen.getByText(opening)).toBeInTheDocument();
    });

    it('offers no Send button, since the card is already there', async () => {
      respondAlreadySent();
      renderPanel({ onViewInPrivateChat: jest.fn() });
      await screen.findByRole('heading', { name: 'You already unpacked this' });

      expect(screen.queryByRole('button', { name: sendName })).not.toBeInTheDocument();
    });

    it('jumps to the card in Private Chat, and closes without taking focus back to the transcript', async () => {
      respondAlreadySent();
      const user = userEvent.setup();
      const onViewInPrivateChat = jest.fn();
      const { onClose } = renderPanel({ onViewInPrivateChat });

      const viewButton = await screen.findByRole('button', { name: 'View in Private Chat' });
      expect(viewButton).toHaveAccessibleDescription("Jumps to Berkie's full explanation");
      await user.click(viewButton);

      expect(onViewInPrivateChat).toHaveBeenCalledWith('card-1');
      expect(onClose).toHaveBeenCalledWith('viewedInPrivateChat');
    });

    it('has no accessibility violations', async () => {
      respondAlreadySent();
      const { container } = renderPanel({ onViewInPrivateChat: jest.fn() });
      await screen.findByRole('button', { name: 'View in Private Chat' });

      expect(await axe(container)).toHaveNoViolations();
    });
  });

  describe('closing', () => {
    it('closes from the close button', async () => {
      neverAnswerPreview();
      const user = userEvent.setup();
      const { onClose } = renderPanel();

      await user.click(screen.getByRole('button', { name: 'Close preview and restore the full transcript' }));

      expect(onClose).toHaveBeenCalledWith('closeButton');
    });

    it('closes with Escape, without passing it on to the rest of the page', async () => {
      neverAnswerPreview();
      const user = userEvent.setup();
      const pageKeys = jest.fn();
      document.addEventListener('keydown', pageKeys);
      const { onClose } = renderPanel();

      await user.keyboard('{Escape}');

      expect(onClose).toHaveBeenCalledWith('escape');
      expect(pageKeys).not.toHaveBeenCalled();
      document.removeEventListener('keydown', pageKeys);
    });
  });

  describe('resizing', () => {
    const handle = () => screen.getByRole('separator', { name: 'Resize transcript and preview' });
    const originalResizeObserver = window.ResizeObserver;
    afterEach(() => {
      window.ResizeObserver = originalResizeObserver;
    });

    it('has a handle between the transcript and the preview that reports how much room the preview has', () => {
      neverAnswerPreview();
      renderPanel();

      expect(handle()).toHaveAttribute('aria-orientation', 'horizontal');
      expect(handle()).toHaveAttribute('aria-valuemin', '25');
      expect(handle()).toHaveAttribute('aria-valuemax', '75');
      expect(handle()).toHaveAttribute('aria-valuenow', '45');
      expect(handle()).toHaveAttribute('tabindex', '0');
    });

    it('fits the preview to its content until the reader resizes it, never taking more than the most room', async () => {
      neverAnswerPreview();
      const user = userEvent.setup();
      const { container } = renderPanel();
      const root = container.querySelector<HTMLElement>('[data-unpack-panel-root]')!;

      expect(root.style.flexBasis).toBe('');
      expect(root.style.maxHeight).toBe('75%');
      act(() => handle().focus());
      await user.keyboard('{ArrowUp}');

      expect(root.style.flexBasis).toBe('50%');
    });

    it('grows and shrinks the preview with the arrow keys, Home and End', async () => {
      neverAnswerPreview();
      const user = userEvent.setup();
      renderPanel();
      act(() => handle().focus());

      await user.keyboard('{ArrowUp}');
      expect(handle()).toHaveAttribute('aria-valuenow', '50');
      await user.keyboard('{ArrowDown}{ArrowDown}');
      expect(handle()).toHaveAttribute('aria-valuenow', '40');
      await user.keyboard('{End}');
      expect(handle()).toHaveAttribute('aria-valuenow', '75');
      await user.keyboard('{Home}');
      expect(handle()).toHaveAttribute('aria-valuenow', '25');
    });

    it.each(['mouse', 'touch'])('follows a %s drag on the handle, within the limits', (pointerType) => {
      neverAnswerPreview();
      renderPanel();
      jest.spyOn(screen.getByTestId('transcript-body'), 'getBoundingClientRect').mockReturnValue({
        top: 100,
        bottom: 500,
        height: 400,
      } as DOMRect);
      handle().setPointerCapture = jest.fn();

      // jsdom has no PointerEvent, and a plain Event carries no position.
      const pointer = (type: string, clientY: number) => {
        const event = new MouseEvent(type, { bubbles: true, clientY });
        Object.assign(event, { pointerId: 1, pointerType });
        fireEvent(handle(), event);
      };

      pointer('pointerdown', 320);
      pointer('pointermove', 300);
      expect(handle()).toHaveAttribute('aria-valuenow', '50');
      pointer('pointermove', 110);
      expect(handle()).toHaveAttribute('aria-valuenow', '75');
      pointer('pointerup', 110);
      pointer('pointermove', 400);

      expect(handle()).toHaveAttribute('aria-valuenow', '75');
    });

    it("never lets the reader shrink the preview below what its content needs, so Send can't be cut off", async () => {
      const resizeCallbacks: ResizeObserverCallback[] = [];
      window.ResizeObserver = class {
        constructor(callback: ResizeObserverCallback) {
          resizeCallbacks.push(callback);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      };
      neverAnswerPreview();
      const user = userEvent.setup();
      const { container } = renderPanel();
      const area = screen.getByTestId('transcript-body');
      const content = container.querySelector<HTMLElement>('[data-unpack-panel-content]')!;
      Object.defineProperty(area, 'clientHeight', { value: 400 });
      Object.defineProperty(handle(), 'offsetHeight', { value: 14 });
      Object.defineProperty(content, 'offsetHeight', { value: 186 });
      jest.spyOn(area, 'getBoundingClientRect').mockReturnValue({ top: 100, bottom: 500, height: 400 } as DOMRect);
      handle().setPointerCapture = jest.fn();
      act(() => resizeCallbacks.forEach((callback) => callback([], {} as ResizeObserver)));

      expect(handle()).toHaveAttribute('aria-valuemin', '50');
      expect(handle()).toHaveAttribute('aria-valuenow', '50');
      act(() => handle().focus());
      await user.keyboard('{ArrowDown}{Home}');
      expect(handle()).toHaveAttribute('aria-valuenow', '50');
      const drag = new MouseEvent('pointermove', { bubbles: true, clientY: 450 });
      Object.assign(drag, { pointerId: 1 });
      fireEvent(handle(), Object.assign(new MouseEvent('pointerdown', { bubbles: true }), { pointerId: 1 }));
      fireEvent(handle(), drag);

      expect(handle()).toHaveAttribute('aria-valuenow', '50');
      expect(container.querySelector<HTMLElement>('[data-unpack-panel-root]')!.style.flexBasis).toBe('50%');
    });
  });

  describe('analytics', () => {
    const eventsFor = (action: string) => mockTrackConversationEvent.mock.calls.filter((call) => call[2] === action);

    it('counts one preview for the passage it opens on', () => {
      neverAnswerPreview();
      const { rerenderPanel } = renderPanel();
      rerenderPanel({ selection: { ...selection } });

      expect(eventsFor('unpack_previewed')).toEqual([['conv-1', 'assistant', 'unpack_previewed', 'passage', 1]]);
    });

    it('counts another preview when the participant picks another passage', () => {
      neverAnswerPreview();
      const { rerenderPanel } = renderPanel();

      rerenderPanel({ selection: wholeChunks('c1', 'c2') });

      expect(eventsFor('unpack_previewed')).toEqual([
        ['conv-1', 'assistant', 'unpack_previewed', 'passage', 1],
        ['conv-1', 'assistant', 'unpack_previewed', 'passage', 2],
      ]);
    });

    it('counts no preview when the highlight covers too many passages', () => {
      neverAnswerPreview();
      renderPanel({ selection: wholeChunks('c1', 'c3') });

      expect(eventsFor('unpack_previewed')).toHaveLength(0);
    });

    it('counts no second preview when the participant tries again', async () => {
      mockSendData.mockResolvedValueOnce({ error: true, status: 503, reason: 'unpackFailed' });
      mockSendData.mockResolvedValueOnce(preview);
      const user = userEvent.setup();
      renderPanel();

      await user.click(await screen.findByRole('button', { name: 'Try again' }));
      await screen.findByText(opening);

      expect(eventsFor('unpack_previewed')).toHaveLength(1);
    });

    it('counts one send, with how many passages it covers, when Send is clicked twice', async () => {
      holdSend();
      const user = userEvent.setup();
      renderPanel({ selection: wholeChunks('c1', 'c2') });

      await sendFromPanel(user);
      await sendFromPanel(user);

      expect(eventsFor('unpack_sent')).toEqual([['conv-1', 'assistant', 'unpack_sent', 'private_chat', 2]]);
    });

    it('counts a send after a failed one as a retry', async () => {
      let sendsSoFar = 0;
      mockSendData.mockImplementation((url: string) =>
        url.endsWith('/preview')
          ? new Promise(() => {})
          : Promise.resolve(
              sendsSoFar++ === 0 ? { error: true, status: 503, reason: 'unpackFailed' } : { askId: 'ask-1', status: 'sent' },
            ),
      );
      const user = userEvent.setup();
      renderPanel();

      await sendFromPanel(user);
      await screen.findByText("Berkie couldn't unpack this just now.");
      await sendFromPanel(user);

      expect(eventsFor('unpack_sent')).toEqual([
        ['conv-1', 'assistant', 'unpack_sent', 'private_chat', 1],
        ['conv-1', 'assistant', 'unpack_sent', 'private_chat_retry', 1],
      ]);
    });
  });

  it('has no accessibility violations', async () => {
    respond();
    const { container } = renderPanel({ selection: wholeChunks('c1', 'c2') });
    await screen.findByText(/ruling's influence/);

    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no accessibility violations while showing the passage limit', async () => {
    neverAnswerPreview();
    const { container } = renderPanel({ selection: wholeChunks('c1', 'c3') });

    expect(await axe(container)).toHaveNoViolations();
  });
});
