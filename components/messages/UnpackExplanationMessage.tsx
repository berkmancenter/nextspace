import { FC, forwardRef, useEffect, useId, useRef, useState } from 'react';
import { People } from '@mui/icons-material';
import {
  MessageProps,
  PseudonymousMessage,
  TranscriptPassageRef,
  UnpackExplanation,
  UnpackShareOutcome,
  UnpackShareState,
} from '../../types.internal';
import { useBotName } from '../../context/ConversationTypeContext';
import {
  formatSaidAt,
  shortenQuote,
  UNPACK_VISUAL_GIVE_UP_MS,
  unpackShareErrorCopy,
  unpackVisualBody,
} from '../../utils/unpackPassage';

interface UnpackExplanationMessageProps extends MessageProps {
  /** Leave out where sharing isn't possible, such as after the event, which hides "Share to Group Chat". */
  onShareToGroupChat?: (messageId: string) => Promise<UnpackShareOutcome>;
  /** Opens Group Chat at the given post. */
  onOpenGroupChatPost?: (messageId: string) => void;
  /** How an earlier share of this card went. The card is rebuilt on each tab switch, so the page keeps it. */
  shareOutcome?: UnpackShareOutcome;
  pseudonym?: string | null;
  /** Leave out when the transcript can't show this card's passage, which keeps the time as plain text. */
  onShowInTranscript?: (passage: TranscriptPassageRef) => void;
  /** The visual message posted for this card, once it has arrived. */
  visual?: PseudonymousMessage;
  /** Opens the drawn visual full size. */
  onImageClick?: (src: string, mimeType: string) => void;
}

const headingClassName = 'text-xs font-semibold uppercase tracking-wider mb-1 text-mediumslateblue';

export const SeeItInGroupChatButton = forwardRef<HTMLButtonElement, { onClick: () => void; 'aria-describedby'?: string }>(
  function SeeItInGroupChatButton({ onClick, 'aria-describedby': describedBy }, ref) {
    return (
      <button
        ref={ref}
        type="button"
        aria-describedby={describedBy}
        onClick={onClick}
        className="rounded-lg border border-[#C7D2FE] bg-[#F5F3FF] px-3 py-1.5 text-sm font-semibold text-[#312E81] hover:bg-[#EDE9FE]"
      >
        See it in Group Chat
      </button>
    );
  },
);

export const ExpandableQuote: FC<{
  quote: string;
  as: 'blockquote' | 'p';
  className?: string;
  toggleClassName?: string;
}> = ({ quote, as: QuoteElement, className, toggleClassName }) => {
  const [expanded, setExpanded] = useState(false);
  const quoteId = useId();
  const shortened = shortenQuote(quote);
  const isCut = shortened !== quote;

  return (
    <>
      <QuoteElement id={quoteId} className={className}>
        &quot;{expanded ? quote : shortened}&quot;
      </QuoteElement>
      {isCut && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={quoteId}
          onClick={() => setExpanded((wasExpanded) => !wasExpanded)}
          className={`min-h-6 self-start text-xs font-semibold underline hover:no-underline ${toggleClassName ?? ''}`}
        >
          {expanded ? 'Show less' : 'Show full quote'}
        </button>
      )}
    </>
  );
};

function useVisualOverdue(waiting: boolean, cardPostedAt?: string): boolean {
  const giveUpAt = cardPostedAt ? new Date(cardPostedAt).getTime() + UNPACK_VISUAL_GIVE_UP_MS : null;
  const [overdue, setOverdue] = useState(() => giveUpAt !== null && Date.now() >= giveUpAt);

  useEffect(() => {
    if (!waiting || giveUpAt === null || overdue) return;
    const timer = setTimeout(() => setOverdue(true), giveUpAt - Date.now());
    return () => clearTimeout(timer);
  }, [waiting, giveUpAt, overdue]);

  return overdue;
}

const VisualImage: FC<{ src: string; alt: string }> = ({ src, alt }) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img src={src} alt={alt} className="block h-auto max-h-96 w-full rounded-md object-contain" />
);

export const UnpackVisualFigure: FC<{
  visual?: PseudonymousMessage;
  cardPostedAt?: string;
  onImageClick?: (src: string, mimeType: string) => void;
  className?: string;
}> = ({ visual, cardPostedAt, onImageClick, className }) => {
  const botName = useBotName();
  const body = visual ? unpackVisualBody(visual) : null;
  const overdue = useVisualOverdue(!body, cardPostedAt);
  const image = body?.status === 'drawn' ? body.media?.[0] : undefined;
  const statusText = image
    ? ''
    : body || overdue
      ? `${botName} couldn't draw a visual this time.`
      : `${botName} is drawing a visual…`;

  return (
    <div className={className}>
      {/* Stays mounted while drawing turns into a result, so a screen reader hears the change. */}
      <p role="status" className={statusText ? 'm-0 text-sm italic text-[#4B5563]' : 'sr-only'}>
        {statusText}
      </p>
      {image && (
        <figure className="m-0 flex flex-col gap-2 rounded-lg bg-[#F8F6FD] p-3">
          <figcaption className={headingClassName}>Visual by {botName}</figcaption>
          {onImageClick ? (
            <button
              type="button"
              onClick={() => onImageClick(`data:${image.mimeType};base64,${image.data}`, image.mimeType)}
              className="block w-full cursor-zoom-in rounded-md focus:outline-none focus-visible:outline-2 focus-visible:outline-[#4845D2]"
            >
              <VisualImage src={`data:${image.mimeType};base64,${image.data}`} alt={body?.altText ?? ''} />
              <span className="sr-only"> (opens full size)</span>
            </button>
          ) : (
            <VisualImage src={`data:${image.mimeType};base64,${image.data}`} alt={body?.altText ?? ''} />
          )}
        </figure>
      )}
    </div>
  );
};

const ShareToGroupChat: FC<{
  messageId: string;
  onShare: (messageId: string) => Promise<UnpackShareOutcome>;
  onOpenGroupChatPost?: (messageId: string) => void;
  earlierOutcome?: UnpackShareOutcome;
  sharingDisabled?: boolean;
  pseudonym?: string | null;
}> = ({ messageId, onShare, onOpenGroupChatPost, earlierOutcome, sharingDisabled, pseudonym }) => {
  const botName = useBotName();
  const hintId = useId();
  const statusId = useId();
  const statusRef = useRef<HTMLParagraphElement>(null);
  const seeItRef = useRef<HTMLButtonElement>(null);
  const refusedRef = useRef<HTMLParagraphElement>(null);
  const [shareState, setShareState] = useState<UnpackShareState>(
    earlierOutcome ? { phase: 'done', outcome: earlierOutcome } : { phase: 'idle' },
  );
  const sharedJustNow = useRef(false);

  const outcome = shareState.phase === 'done' ? shareState.outcome : null;
  const shared = outcome?.ok ? outcome : null;
  const errorCopy = outcome && !outcome.ok ? unpackShareErrorCopy(outcome.reason, botName, outcome.message) : null;
  const canShare = shareState.phase !== 'sharing' && (errorCopy?.canSend ?? true);
  const refusedForGood = !!outcome && !outcome.ok && outcome.reason === 'sharingDisabled';

  // The Share button is gone once shared, so focus would fall to the page unless it moves to what replaced it.
  useEffect(() => {
    if (shared && sharedJustNow.current) (seeItRef.current ?? statusRef.current)?.focus();
  }, [shared]);

  useEffect(() => {
    if (refusedForGood && sharedJustNow.current) refusedRef.current?.focus();
  }, [refusedForGood]);

  const handleShare = async () => {
    if (!canShare) return;
    sharedJustNow.current = true;
    setShareState({ phase: 'sharing' });
    setShareState({ phase: 'done', outcome: await onShare(messageId) });
  };

  if (sharingDisabled || refusedForGood) {
    // A card that was never shared and loaded without sharing just has no button; a click needs an answer.
    if (!earlierOutcome?.ok && !refusedForGood) return null;
    return (
      <p ref={refusedRef} tabIndex={-1} className="px-4 py-3 bg-white border-t border-[#D1C4E9] focus:outline-none">
        Sharing options are not enabled for this post.
      </p>
    );
  }

  if (shared) {
    return (
      <div className="flex flex-wrap items-center gap-3 px-4 py-3 bg-white border-t border-[#D1C4E9]">
        <p id={statusId} ref={statusRef} role="status" tabIndex={-1} className="font-semibold focus:outline-none">
          {shared.status === 'alreadyPosted' ? shared.text : 'Shared to Group Chat.'}
        </p>
        {onOpenGroupChatPost && (
          <SeeItInGroupChatButton
            ref={seeItRef}
            aria-describedby={statusId}
            onClick={() => onOpenGroupChatPost(shared.messageId)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-3 bg-white border-t border-[#D1C4E9]">
      {/* aria-disabled, not disabled: a disabled button drops keyboard focus to the page. */}
      <button
        type="button"
        onClick={handleShare}
        aria-disabled={!canShare}
        aria-describedby={hintId}
        className="flex h-10 shrink-0 items-center gap-2 rounded-full border border-[#C7D2FE] bg-white px-4 text-sm font-semibold text-[#312E81] hover:bg-[#F5F3FF] aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
      >
        <People sx={{ fontSize: 16 }} aria-hidden="true" />
        Share to Group Chat
      </button>
      <span id={hintId} className="text-[13px] leading-snug text-[#4B5563]">
        {shareState.phase === 'sharing'
          ? 'Sharing…'
          : pseudonym
            ? `Posts it in Group Chat as ${pseudonym}.`
            : 'Posts it in Group Chat under your pseudonym.'}
      </span>
      {errorCopy && (
        <p role="alert" className="basis-full text-sm text-[#B91C1C]">
          {errorCopy.message}
        </p>
      )}
    </div>
  );
};

export const UnpackExplanationMessage: FC<UnpackExplanationMessageProps> = ({
  message,
  onShareToGroupChat,
  onOpenGroupChatPost,
  shareOutcome,
  pseudonym,
  onShowInTranscript,
  visual,
  onImageClick,
}) => {
  const {
    quote,
    passage,
    chunkIds,
    range,
    whatTheyreSaying,
    whyItMatters,
    destination,
    groupChatShare,
    sharingDisabled,
    requestedAt,
    expectsVisual,
  } = message.body as UnpackExplanation;
  const saidAt = `Said at ${formatSaidAt(passage.start)}`;
  // Cards sent before the server recorded the request time only have their own post time
  const askedAt = requestedAt ?? message.createdAt;
  // A share made on this visit is newer than what the card had when it loaded
  const earlierShareOutcome: UnpackShareOutcome | undefined =
    shareOutcome ?? (groupChatShare && { ok: true, ...groupChatShare });

  return (
    <div className="flex flex-col gap-3" style={{ width: '85%' }}>
      <div
        data-testid="unpack-ask"
        className="self-end max-w-[90%] rounded-2xl bg-[#F3D5DA] px-4 py-3 text-sm text-gray-900"
      >
        <p className="text-xs font-semibold uppercase tracking-wider mb-1 text-[#7F1D2D]">
          Unpack this
          {askedAt && (
            <>
              {' '}
              <span aria-hidden="true">·</span> {formatSaidAt(askedAt)}
            </>
          )}
        </p>
        <ExpandableQuote quote={quote} as="p" toggleClassName="mt-1 text-[#7F1D2D]" />
      </div>

      <div
        data-testid="unpack-explanation"
        className="w-full rounded-xl overflow-hidden shadow-sm border border-[#D1C4E9] text-sm text-gray-800"
      >
        <p className="px-4 pt-3 bg-white">
          {onShowInTranscript ? (
            <button
              type="button"
              onClick={() => onShowInTranscript({ chunkIds, range })}
              className="min-h-6 rounded-full bg-[#EEF0FF] px-2.5 py-0.5 text-xs font-semibold text-[#3730A3] hover:bg-[#E0E7FF] hover:underline"
            >
              {saidAt} · Show in transcript
            </button>
          ) : (
            <span className="inline-block rounded-full bg-[#EEF0FF] px-2.5 py-0.5 text-xs font-semibold text-[#3730A3]">
              {saidAt}
            </span>
          )}
        </p>

        <section className="px-4 py-3 bg-white border-l-[3px] border-l-[#7B78E5]">
          <h3 className={headingClassName}>In plain words</h3>
          <p>{whatTheyreSaying}</p>
        </section>

        {expectsVisual && (
          <UnpackVisualFigure
            visual={visual}
            cardPostedAt={message.createdAt}
            onImageClick={onImageClick}
            className="px-4 py-3 bg-white border-l-[3px] border-l-[#7B78E5]"
          />
        )}

        <section className="px-4 py-3 bg-white border-l-[3px] border-l-[#7B78E5]">
          <h3 className={headingClassName}>Why it matters here</h3>
          <p>{whyItMatters}</p>
        </section>

        {onShareToGroupChat && message.id && destination === 'privateChat' && (
          <ShareToGroupChat
            messageId={message.id}
            onShare={onShareToGroupChat}
            onOpenGroupChatPost={onOpenGroupChatPost}
            earlierOutcome={earlierShareOutcome}
            sharingDisabled={sharingDisabled}
            pseudonym={pseudonym}
          />
        )}
      </div>
    </div>
  );
};
