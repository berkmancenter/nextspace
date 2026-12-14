import React, { FC, KeyboardEvent, PointerEvent, RefObject, useEffect, useId, useRef, useState } from 'react';
import { CheckCircle, Close } from '@mui/icons-material';
import { sendUnpackToPrivateChat, useUnpackPreview } from '../hooks/useUnpackPreview';
import { useAutoClose } from '../hooks/useAutoClose';
import { useBotName } from '../context/ConversationTypeContext';
import {
  TranscriptChunkText,
  UnpackCloseReason,
  UnpackConfirmPlace,
  UnpackErrorReason,
  UnpackSelection,
  UnpackSendState,
} from '../types.internal';
import { trackConversationEvent } from '../utils/analytics';
import { formatTimeRange } from '../utils/catchUp';
import {
  formatSaidAt,
  isPassageTooLong,
  othersAskedCount,
  othersAskedLabel,
  passageChunkIds,
  passageKey,
  passageLimitNote,
  previewOpening,
  unpackErrorCopy,
  widenSelection,
  UNPACK_CONFIRMATION_CLOSE_MS,
  UNPACK_MAX_PASSAGES,
} from '../utils/unpackPassage';

interface UnpackPanelProps {
  conversationId: string;
  /** The server checks it against the transcript channel, as it does when the page reads the transcript. */
  transcriptPasscode?: string;
  selection: UnpackSelection;
  /** The transcript chunks on the page, in spoken order. */
  chunks: TranscriptChunkText[];
  confirmIn: UnpackConfirmPlace;
  onSent: (status: 'sent' | 'pending') => void;
  onClose: (reason: UnpackCloseReason) => void;
  /** Opens Private Chat at a card. Leave out to offer no way there from a passage that was already sent. */
  onViewInPrivateChat?: (messageId: string) => void;
  /** Defaults to true. Read each time the panel opens a new passage. */
  focusOnOpen?: boolean;
  /** Live counts of people who sent an ask about each chunk, by chunk ID, from the transcript feed. */
  askCounts?: Record<string, number>;
  /** Chunks this participant's own Private Chat cards cover, so their own ask isn't shown as someone else's. */
  ownAskChunkIds?: string[];
}

/** The preview's share of the transcript's height, in percent. The smallest is its content's height once measured. */
const PANEL_SIZE = { unmeasuredMin: 25, max: 75, initial: 45, step: 5 };

const labelClassName = 'text-[11px] font-bold uppercase tracking-[0.08em]';
const closeButtonClassName =
  'flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-0 bg-[#EDE9FE] text-[#312E81] hover:bg-[#DDD6FE] lg:h-[30px] lg:w-[30px]';

const primaryButtonClassName =
  'flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl border-0 bg-[#4845D2] px-3.5 py-2.5 text-center text-white hover:bg-[#3B38B8] aria-disabled:cursor-not-allowed aria-disabled:opacity-60 lg:min-h-0 lg:items-start lg:self-start lg:rounded-[10px] lg:px-3 lg:text-left';

const clampSize = (size: number, min: number) => Math.min(PANEL_SIZE.max, Math.max(min, Math.round(size)));

const ResizeHandle: FC<{
  size: number;
  min: number;
  onResize: (size: number) => void;
  handleRef: RefObject<HTMLDivElement>;
}> = ({ size, min, onResize, handleRef }) => {
  const dragPointer = useRef<number | null>(null);

  const sizeAt = (handle: HTMLElement, clientY: number) => {
    const area = handle.parentElement?.parentElement?.getBoundingClientRect();
    return area && area.height > 0 ? clampSize(((area.bottom - clientY) / area.height) * 100, min) : size;
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    dragPointer.current = event.pointerId;
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragPointer.current !== event.pointerId) return;
    onResize(sizeAt(event.currentTarget, event.clientY));
  };

  const endDrag = () => {
    dragPointer.current = null;
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = {
      ArrowUp: size + PANEL_SIZE.step,
      ArrowDown: size - PANEL_SIZE.step,
      Home: min,
      End: PANEL_SIZE.max,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onResize(clampSize(next, min));
  };

  return (
    <div
      ref={handleRef}
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize transcript and preview"
      aria-valuemin={min}
      aria-valuemax={PANEL_SIZE.max}
      aria-valuenow={size}
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={handleKeyDown}
      className="flex h-3.5 shrink-0 cursor-row-resize touch-none items-center justify-center bg-[#34224D] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#A5B4FC]"
    >
      <span aria-hidden="true" className="h-1 w-9 rounded-full bg-[#8B7FB0]" />
    </div>
  );
};

/** A bar that fills as an auto-closing message runs out of time. The message's text already says when it closes. */
export const AutoCloseBar: FC<{ remainingFraction: number; className: string }> = ({ remainingFraction, className }) => (
  <div aria-hidden="true" className={`h-1 overflow-hidden ${className}`}>
    <div
      data-testid="auto-close-progress"
      className="h-full bg-[#4845D2]"
      style={{ width: `${(1 - remainingFraction) * 100}%` }}
    />
  </div>
);

const SentConfirmation: FC<{ pending: boolean; onClose: (reason: UnpackCloseReason) => void }> = ({ pending, onClose }) => {
  const botName = useBotName();
  const { remainingFraction, pauseHandlers } = useAutoClose(UNPACK_CONFIRMATION_CLOSE_MS, () => onClose('timedOut'));
  return (
    <div className="flex flex-col gap-2" {...pauseHandlers}>
      <div className="flex items-center justify-between gap-3">
        <p className="m-0 flex items-center gap-2 text-base font-bold">
          <CheckCircle sx={{ fontSize: 20, color: '#4845D2' }} aria-hidden="true" />
          {pending ? `${botName} is finishing your full description` : 'Full description sent to your Private Chat'}
        </p>
        <button
          type="button"
          aria-label="Close and restore the full transcript"
          onClick={() => onClose('closeButton')}
          className={closeButtonClassName}
        >
          <Close fontSize="small" aria-hidden="true" />
        </button>
      </div>
      <p className="m-0 text-sm leading-[1.45] text-[#374151]">
        {pending ? 'It will appear in your Private Chat on the left.' : "It's open on the left."} Select another passage to
        unpack it.
      </p>
      <p className="m-0 pb-3.5 text-xs text-[#6B7280]">
        This panel closes in {UNPACK_CONFIRMATION_CLOSE_MS / 1000} seconds.
      </p>
      <AutoCloseBar remainingFraction={remainingFraction} className="-mx-4 bg-[#E5E0F7] lg:-mx-[22px]" />
    </div>
  );
};

const LoadingLine: FC<{ botName: string }> = ({ botName }) => (
  <div className="flex items-center gap-2">
    <p className="m-0 text-[15px] text-[#4B5563]">{botName} is reading this</p>
    <svg
      data-testid="unpack-loading-dots"
      className="w-6 h-3 shrink-0 fill-[#4B5563]"
      viewBox="0 0 40 10"
      aria-hidden="true"
    >
      <circle className="motion-safe:animate-bounce" cx="5" cy="5" r="4" />
      <circle className="motion-safe:animate-bounce [animation-delay:-0.2s]" cx="20" cy="5" r="4" />
      <circle className="motion-safe:animate-bounce [animation-delay:-0.4s]" cx="35" cy="5" r="4" />
    </svg>
  </div>
);

const passageCountLine = (chunks: TranscriptChunkText[], ids: string[]) => {
  const count = `${ids.length} passages`;
  const first = chunks.find(({ id }) => id === ids[0])?.createdAt;
  const last = chunks.find(({ id }) => id === ids[ids.length - 1])?.createdAt;
  const times = first && last ? formatTimeRange(new Date(first), new Date(last)) : '';
  return times ? `${count} · ${times}` : count;
};

const UnpackPanelContent: FC<
  Omit<UnpackPanelProps, 'focusOnOpen'> & {
    focusOnOpen: boolean;
    contentRef: (element: HTMLDivElement | null) => void;
  }
> = ({
  focusOnOpen,
  contentRef,
  conversationId,
  transcriptPasscode,
  selection,
  chunks,
  confirmIn,
  onSent,
  onClose,
  onViewInPrivateChat,
  askCounts = {},
  ownAskChunkIds,
}) => {
  const botName = useBotName();
  const titleId = useId();
  const sendLabelId = useId();
  const sendHintId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const [sendState, setSendState] = useState<UnpackSendState>({ phase: 'idle' });
  const focusOnOpenRef = useRef(focusOnOpen);
  const mountedRef = useRef(false);

  useEffect(() => {
    if (focusOnOpenRef.current) sectionRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const widened = widenSelection(chunks, selection);
  const passageIds = passageChunkIds(chunks, widened?.range ?? selection);
  const overLimit = passageIds.length > UNPACK_MAX_PASSAGES;
  const tooLong = !!widened && isPassageTooLong(widened.quote);
  const previewRange = widened && !overLimit && !tooLong ? widened.range : null;
  const { state: preview, retry } = useUnpackPreview(conversationId, previewRange, transcriptPasscode);

  // Mount only: the panel remounts for each passage picked, so live transcript updates never count one twice.
  useEffect(() => {
    if (previewRange) trackConversationEvent(conversationId, 'assistant', 'unpack_previewed', 'passage', passageIds.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const alreadySent = preview.status === 'ready' ? preview.sentToPrivateChat : undefined;
  const passageError: UnpackErrorReason | null = !widened ? 'selectionBackwards' : tooLong ? 'selectionTooLong' : null;
  const previewErrorCopy = passageError
    ? unpackErrorCopy(passageError, botName)
    : preview.status === 'error'
      ? unpackErrorCopy(preview.reason, botName)
      : null;
  const sendOutcome = sendState.phase === 'done' ? sendState.outcome : null;
  const sent = sendOutcome?.ok ? sendOutcome : null;
  const confirmed = !!sent && confirmIn === 'panel';
  const sendErrorCopy = sendOutcome && !sendOutcome.ok ? unpackErrorCopy(sendOutcome.reason, botName) : null;
  const canSend =
    !!widened && sendState.phase !== 'sending' && (previewErrorCopy?.canSend ?? true) && (sendErrorCopy?.canSend ?? true);
  const othersAsked =
    preview.status === 'ready' && !alreadySent && !sent ? othersAskedCount(preview.askCounts, askCounts, ownAskChunkIds) : 0;

  // The Send button is gone once sent, so focus would fall to the page unless it moves to what replaced it.
  useEffect(() => {
    if (!confirmed) return;
    const active = document.activeElement;
    const panel = statusRef.current?.closest('section');
    if (active && active !== document.body && !panel?.contains(active)) return;
    statusRef.current?.focus();
  }, [confirmed]);

  const handleSend = async () => {
    if (!widened || !canSend) return;
    const retrying = sendOutcome?.ok === false;
    trackConversationEvent(
      conversationId,
      'assistant',
      'unpack_sent',
      retrying ? 'private_chat_retry' : 'private_chat',
      passageIds.length,
    );
    setSendState({ phase: 'sending' });
    const outcome = await sendUnpackToPrivateChat(conversationId, widened.range, transcriptPasscode);
    // The participant closed the panel or picked another passage while this was sending
    if (!mountedRef.current) return;
    setSendState({ phase: 'done', outcome });
    if (!outcome.ok) return;
    onSent(outcome.status);
    if (confirmIn === 'privateChat') onClose('sent');
  };

  const handleViewInPrivateChat = () => {
    if (!alreadySent || !onViewInPrivateChat) return;
    onViewInPrivateChat(alreadySent.messageId);
    onClose('viewedInPrivateChat');
  };

  const handleRetry = () => {
    retry();
    previewRef.current?.focus();
  };

  const limitNote = passageLimitNote(botName);

  return (
    <section
      ref={sectionRef}
      aria-labelledby={titleId}
      tabIndex={-1}
      data-unpack-panel
      className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-[#F8F6FD] text-[#0B0D0E] focus:outline-none"
    >
      <div
        ref={contentRef}
        data-unpack-panel-content
        className={`flex flex-col gap-3 p-4 lg:gap-3.5 lg:px-[22px] lg:py-[18px] ${confirmed ? 'pb-0 lg:pb-0' : ''}`}
      >
        <div className={confirmed ? 'sr-only' : 'flex items-center justify-between gap-2'}>
          <div className="flex flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h2 id={titleId} className="m-0 text-base font-bold">
                {alreadySent ? 'You already unpacked this' : `Unpack this with ${botName}`}
              </h2>
              {othersAsked > 0 && (
                <p className="m-0 rounded-full bg-[#E0E7FF] px-2.5 py-[3px] text-xs font-semibold text-[#312E81]">
                  {othersAskedLabel(othersAsked)}
                </p>
              )}
            </div>
            {alreadySent ? (
              <p className="m-0 text-xs text-[#4B5563]">at {formatSaidAt(alreadySent.sentAt)}</p>
            ) : (
              passageIds.length > 1 &&
              !overLimit && <p className="m-0 text-xs text-[#4B5563]">{passageCountLine(chunks, passageIds)}</p>
            )}
          </div>
          {!confirmed && (
            <button
              type="button"
              aria-label="Close preview and restore the full transcript"
              onClick={() => onClose('closeButton')}
              className={closeButtonClassName}
            >
              <Close fontSize="small" aria-hidden="true" />
            </button>
          )}
        </div>

        {!confirmed && (
          <div ref={previewRef} aria-live="polite" tabIndex={-1} className="flex flex-col gap-1.5 focus:outline-none">
            {overLimit ? (
              <>
                <p className="m-0 text-[15px] font-semibold">{limitNote.title}</p>
                <p className="m-0 text-sm text-[#374151]">{limitNote.detail}</p>
              </>
            ) : (
              <>
                {alreadySent ? (
                  <span className={`${labelClassName} text-[#4845D2]`}>
                    <span className="hidden lg:inline">{botName}&apos;s explanation · </span>In your Private Chat
                  </span>
                ) : (
                  <span className={`${labelClassName} text-[#4845D2]`}>{botName}&apos;s explanation · Preview</span>
                )}
                {previewErrorCopy ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <p className="m-0 text-[15px] text-[#B91C1C]">{previewErrorCopy.message}</p>
                    {previewErrorCopy.canRetry && !passageError && (
                      <button
                        type="button"
                        onClick={handleRetry}
                        className="rounded-lg border border-[#C7D2FE] bg-[#F5F3FF] px-3 py-1.5 text-sm font-semibold text-[#312E81] hover:bg-[#EDE9FE]"
                      >
                        Try again
                      </button>
                    )}
                  </div>
                ) : preview.status === 'ready' ? (
                  <p className="m-0 text-[15px] leading-[1.55]">{previewOpening(preview.explanation.whatTheyreSaying)}</p>
                ) : (
                  <LoadingLine botName={botName} />
                )}
              </>
            )}
          </div>
        )}

        {/* Stays on the page before sending, since screen readers skip a live region that arrives with its text. */}
        <div ref={statusRef} role="status" tabIndex={-1} className="focus:outline-none">
          {confirmed && <SentConfirmation pending={sent.status === 'pending'} onClose={onClose} />}
        </div>

        {alreadySent && onViewInPrivateChat && (
          <button
            type="button"
            onClick={handleViewInPrivateChat}
            aria-labelledby={sendLabelId}
            aria-describedby={sendHintId}
            className={primaryButtonClassName}
          >
            <span id={sendLabelId} className="text-[15px] font-semibold lg:text-sm">
              View in Private Chat
            </span>
            <span id={sendHintId} className="text-xs text-[#E0E7FF]">
              Jumps to {botName}&apos;s full explanation
            </span>
          </button>
        )}

        {!confirmed && !overLimit && !alreadySent && (
          <div className="flex flex-col gap-2">
            {/* aria-disabled, not disabled: a disabled button drops keyboard focus to the page. */}
            <button
              type="button"
              onClick={handleSend}
              aria-disabled={!canSend}
              aria-labelledby={sendLabelId}
              aria-describedby={sendHintId}
              className={primaryButtonClassName}
            >
              <span id={sendLabelId} className="text-[15px] font-semibold lg:text-sm">
                Send full description to my Private Chat
              </span>
              <span id={sendHintId} className="text-xs text-[#E0E7FF]">
                {sendState.phase === 'sending' ? 'Sending…' : 'Only you see it'}
              </span>
            </button>
            {sendErrorCopy && (
              <p role="alert" className="m-0 text-sm text-[#B91C1C]">
                {sendErrorCopy.message}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
};

/**
 * Preview of a transcript passage, in a resizable panel under the transcript. Mount it when a passage is
 * picked and unmount it on close.
 */
export const UnpackPanel: FC<UnpackPanelProps> = ({ focusOnOpen = true, ...props }) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  const [contentElement, setContentElement] = useState<HTMLDivElement | null>(null);
  // Null until the reader resizes it, so the preview takes only the room its content needs
  const [size, setSize] = useState<number | null>(null);
  const [contentSize, setContentSize] = useState<number | null>(null);

  useEffect(() => {
    const area = rootRef.current?.parentElement;
    if (!contentElement || !area || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (area.clientHeight === 0) return;
      const needed = (handleRef.current?.offsetHeight ?? 0) + contentElement.offsetHeight;
      // Rounded up, so a fraction of a pixel never hides the bottom of Send
      setContentSize(Math.min(PANEL_SIZE.max, Math.ceil((needed / area.clientHeight) * 100)));
    });
    observer.observe(contentElement);
    observer.observe(area);
    return () => observer.disconnect();
  }, [contentElement]);

  const minSize = contentSize ?? PANEL_SIZE.unmeasuredMin;
  const shownSize = size === null ? (contentSize ?? PANEL_SIZE.initial) : Math.max(size, minSize);
  const onClose = props.onClose;

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    onClose('escape');
  };

  return (
    <div
      ref={rootRef}
      data-unpack-panel-root
      onKeyDown={handleKeyDown}
      className="flex min-h-0 shrink-0 flex-col"
      style={size === null ? { maxHeight: `${PANEL_SIZE.max}%` } : { flexBasis: `${shownSize}%` }}
    >
      <ResizeHandle handleRef={handleRef} size={shownSize} min={minSize} onResize={setSize} />
      <UnpackPanelContent
        key={passageKey(props.selection)}
        focusOnOpen={focusOnOpen}
        contentRef={setContentElement}
        {...props}
      />
    </div>
  );
};
