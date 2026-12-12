import {
  UnpackAskCount,
  ChunkTextPiece,
  PseudonymousMessage,
  UnpackedPassage,
  TextSpan,
  TranscriptPassageRef,
  TranscriptChunkText,
  UnpackErrorCopy,
  UnpackErrorReason,
  UnpackSelection,
  UnpackVisualMessage,
  WidenedPassage,
} from '../types.internal';

/** Matches the server's limit (llm_engine UNPACK_PASSAGE_MAX_CHARACTERS) on the widened quote. */
export const UNPACK_MAX_PASSAGE_CHARACTERS = 2000;

/** Matches the server's limit (llm_engine UNPACK_MAX_PASSAGES): transcript chunks with words in one ask. */
export const UNPACK_MAX_PASSAGES = 2;

/** How long the "sent" confirmation stays up, unless the participant is reading it with the pointer or keyboard. */
export const UNPACK_CONFIRMATION_CLOSE_MS = 10 * 1000;

/** Shorter selections are usually a stray double-click on one word, not a request. */
export const UNPACK_MIN_WORDS = 3;

/**
 * The server stops waiting on the image model after 90 seconds, so a card still drawing after this lost its drawing
 * to a server restart and would otherwise say "drawing" forever.
 */
export const UNPACK_VISUAL_GIVE_UP_MS = 3 * 60 * 1000;

const PREVIEW_MAX_CHARACTERS = 240;

// Firefox before 125 and Safari before 14.1 lack Intl.Segmenter; creating it at import would break every page.
let segmenter: Intl.Segmenter | null | undefined;
const getSegmenter = () => {
  if (segmenter === undefined) {
    segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('en', { granularity: 'sentence' }) : null;
  }
  return segmenter;
};

// Intl.Segmenter ends a sentence at any period before a capital letter, so "Dr. Patel" would split in two.
// "etc." and "No." are left out because speakers often end a sentence with them.
const ENDS_WITH_ABBREVIATION =
  /(?:\b(?:Dr|Mr|Mrs|Ms|Prof|St|Jr|Sr|Gen|Sen|Rep|Gov|vs|cf)\.|\b(?:e\.g|i\.e)\.|\b(?:[A-Z]\.){2,})\s*$/;
const isSpace = (character: string) => /\s/.test(character);

/*
 * sentenceSpans, sentenceStart, sentenceEnd and the space skipping copy llm_engine's buildPassage
 * (src/agents/eventAssistant/unpackPassage.ts) so the instant quote matches the one the server explains.
 */
function sentenceSpans(text: string): { start: number; end: number }[] {
  const sentences = getSegmenter();
  if (!sentences) return [{ start: 0, end: text.length }];
  const spans: { start: number; end: number }[] = [];
  for (const { index, segment } of sentences.segment(text)) {
    const previous = spans[spans.length - 1];
    if (previous && ENDS_WITH_ABBREVIATION.test(text.slice(previous.start, previous.end))) {
      previous.end = index + segment.length;
    } else {
      spans.push({ start: index, end: index + segment.length });
    }
  }
  return spans;
}

function sentenceStart(text: string, offset: number): number {
  return sentenceSpans(text).find(({ end }) => offset < end)?.start ?? text.length;
}

function sentenceEnd(text: string, offset: number): number {
  if (offset === 0) return 0;
  return sentenceSpans(text).find(({ end }) => offset <= end)?.end ?? text.length;
}

function skipSpacesForward(text: string, from: number, to: number): number {
  let offset = from;
  while (offset < to && isSpace(text[offset])) offset += 1;
  return offset;
}

function skipSpacesBack(text: string, from: number, to: number): number {
  let offset = to;
  while (offset > from && isSpace(text[offset - 1])) offset -= 1;
  return offset;
}

/**
 * Widens a selection to whole sentences, each end inside its own chunk.
 * @param chunks - the transcript chunks on the page, in spoken order
 * @param selection - what the participant selected
 * @returns the widened range and its quote, or null when a chunk is missing or nothing with words is selected
 */
export function widenSelection(chunks: TranscriptChunkText[], selection: UnpackSelection): WidenedPassage | null {
  const startIndex = chunks.findIndex((chunk) => chunk.id === selection.startMessageId);
  const endIndex = chunks.findIndex((chunk) => chunk.id === selection.endMessageId);
  if (startIndex === -1 || endIndex === -1 || startIndex > endIndex) return null;
  if (startIndex === endIndex && selection.startOffset >= selection.endOffset) return null;

  const selected = chunks.slice(startIndex, endIndex + 1);
  const pieces = selected.flatMap((chunk, i) => {
    const { text } = chunk;
    let from = 0;
    let to = text.length;
    if (i === 0) from = sentenceStart(text, skipSpacesForward(text, selection.startOffset, text.length));
    if (i === selected.length - 1) to = sentenceEnd(text, skipSpacesBack(text, 0, selection.endOffset));
    from = skipSpacesForward(text, from, to);
    to = skipSpacesBack(text, from, to);
    return from < to ? [{ id: chunk.id, from, to, text: text.slice(from, to) }] : [];
  });
  if (pieces.length === 0) return null;

  const first = pieces[0];
  const last = pieces[pieces.length - 1];
  return {
    quote: pieces.map(({ text }) => text).join(' '),
    range: { startMessageId: first.id, startOffset: first.from, endMessageId: last.id, endOffset: last.to },
  };
}

export const passageKey = ({ startMessageId, startOffset, endMessageId, endOffset }: UnpackSelection): string =>
  `${startMessageId}:${startOffset}-${endMessageId}:${endOffset}`;

const splitWords = (text: string): string[] => text.split(/\s+/).filter(Boolean);

export const countWords = (text: string): number => splitWords(text).length;

export const isPassageTooLong = (quote: string): boolean => quote.length > UNPACK_MAX_PASSAGE_CHARACTERS;

/** About three lines of a chat card. */
export const UNPACK_QUOTE_MAX_WORDS = 30;

export function shortenQuote(quote: string, maxWords: number = UNPACK_QUOTE_MAX_WORDS): string {
  const words = splitWords(quote);
  if (words.length <= maxWords) return quote;
  return `${words
    .slice(0, maxWords)
    .join(' ')
    .replace(/[\s.,;:!?…—–-]+$/, '')}…`;
}

export const formatSaidAt = (isoTime: string): string =>
  new Date(isoTime).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true });

/** The opening one or two sentences of the explanation, cut from the real text so the preview is its true start. */
export function previewOpening(whatTheyreSaying: string): string {
  const all = sentenceSpans(whatTheyreSaying).map(({ start, end }) => whatTheyreSaying.slice(start, end));
  const twoSentences = all.slice(0, 2).join('').trim();
  const opening = twoSentences.length > PREVIEW_MAX_CHARACTERS ? all[0].trim() : twoSentences;
  return opening.length < whatTheyreSaying.trim().length ? `${opening}…` : opening;
}

/** The chunks a selection covers, in spoken order, leaving out chunks with no words as the server does. */
export function passageChunkIds(chunks: TranscriptChunkText[], selection: UnpackSelection): string[] {
  const start = chunks.findIndex(({ id }) => id === selection.startMessageId);
  const end = chunks.findIndex(({ id }) => id === selection.endMessageId);
  if (start === -1 || end === -1) return [];
  return chunks
    .slice(start, end + 1)
    .filter(({ text }) => text.trim())
    .map(({ id }) => id);
}

/**
 * The selection after a phone tap. Selected passages always stay next to each other in the transcript.
 * @param selectedIds The selected chunk IDs, in spoken order.
 * @param tappedId The chunk that was tapped.
 * @param orderedIds Every chunk ID on the page, in spoken order.
 * @returns The new selection, and whether the tap was refused for going past the limit.
 */
export function nextTappedPassages(
  selectedIds: string[],
  tappedId: string,
  orderedIds: string[],
): { ids: string[]; overLimit: boolean } {
  if (selectedIds.includes(tappedId)) return { ids: selectedIds.filter((id) => id !== tappedId), overLimit: false };

  const tapped = orderedIds.indexOf(tappedId);
  const first = orderedIds.indexOf(selectedIds[0]);
  const last = orderedIds.indexOf(selectedIds[selectedIds.length - 1]);
  const isNeighbor = first !== -1 && last !== -1 && (tapped === first - 1 || tapped === last + 1);
  if (!isNeighbor) return { ids: [tappedId], overLimit: false };
  if (selectedIds.length >= UNPACK_MAX_PASSAGES) return { ids: selectedIds, overLimit: true };
  return { ids: tapped < first ? [tappedId, ...selectedIds] : [...selectedIds, tappedId], overLimit: false };
}

export const passageLimitNote = (botName: string): { title: string; detail: string } => ({
  title: `${botName} can unpack up to ${UNPACK_MAX_PASSAGES} passages at a time.`,
  detail: `Unpack these first, then pick the next ones. Or ask ${botName} about any part of the talk in your Private Chat.`,
});

const errorCopy = (botName: string): Record<UnpackErrorReason, UnpackErrorCopy> => {
  const unreadableSelection = {
    message: `${botName} couldn't read that selection. Try selecting it again.`,
    canRetry: false,
    canSend: false,
  };
  return {
    selectionTooLong: { message: 'Select a shorter passage.', canRetry: false, canSend: false },
    tooManyPassages: {
      message: `${passageLimitNote(botName).title} ${passageLimitNote(botName).detail}`,
      canRetry: false,
      canSend: false,
    },
    unpackFailed: { message: `${botName} couldn't unpack this just now.`, canRetry: true, canSend: true },
    rateLimited: {
      message: "You've asked about a lot of passages this minute. Wait a moment, then try again.",
      canRetry: true,
      canSend: true,
    },
    unpackerOff: { message: 'Unpacking passages is turned off for this event.', canRetry: false, canSend: false },
    noAssistant: { message: 'This event has no assistant to unpack passages.', canRetry: false, canSend: false },
    noPrivateChat: {
      message: `${botName} couldn't find your Private Chat. Reload the page, then try again.`,
      canRetry: false,
      canSend: false,
    },
    eventLocked: {
      message: `This event is locked, so ${botName} can't post to your Private Chat.`,
      canRetry: false,
      canSend: false,
    },
    wrongPasscode: {
      message: "This page's transcript link has changed. Reload the page, then try again.",
      canRetry: false,
      canSend: false,
    },
    chunkNotInTranscript: unreadableSelection,
    offsetPastEnd: unreadableSelection,
    selectionBackwards: unreadableSelection,
    groupChatRateLimited: {
      message: "You've shared to Group Chat recently. Wait a few minutes, then try again.",
      canRetry: true,
      canSend: true,
    },
    noGroupChat: { message: 'This event has no Group Chat to share to.', canRetry: false, canSend: false },
    cardNotFound: { message: 'This explanation is no longer available to share.', canRetry: false, canSend: false },
    eventNotStarted: { message: 'You can share to Group Chat once the event starts.', canRetry: true, canSend: true },
    eventEnded: {
      message: "This event has ended, so you can't share to Group Chat anymore.",
      canRetry: false,
      canSend: false,
    },
    sharingDisabled: { message: 'Sharing options are not enabled for this post.', canRetry: false, canSend: false },
  };
};

const GENERAL_ERROR: UnpackErrorCopy = { message: 'Something went wrong. Try again.', canRetry: true, canSend: true };

export const unpackErrorCopy = (reason: UnpackErrorReason | undefined, botName: string): UnpackErrorCopy =>
  (reason && errorCopy(botName)[reason]) || GENERAL_ERROR;

/**
 * Sharing posts a card that already exists, so a few reasons mean something different than they do for a send.
 * @param serverMessage The refusal's own message. Used for the Group Chat time limit, which only the server knows.
 */
export function unpackShareErrorCopy(
  reason: UnpackErrorReason | undefined,
  botName: string,
  serverMessage?: string,
): UnpackErrorCopy {
  if (reason === 'groupChatRateLimited' && serverMessage) {
    return { ...unpackErrorCopy(reason, botName), message: serverMessage };
  }
  if (reason === 'eventLocked') {
    return { message: `This event is locked, so ${botName} can't post to Group Chat.`, canRetry: false, canSend: false };
  }
  if (reason === 'chunkNotInTranscript') {
    return {
      message: "This passage is no longer in the transcript, so it can't be shared.",
      canRetry: false,
      canSend: false,
    };
  }
  // A share only fails this way when another share of the same passage is still posting.
  if (reason === 'unpackFailed') {
    return {
      message: 'Someone else is sharing this passage right now. Try again in a moment.',
      canRetry: true,
      canSend: true,
    };
  }
  // A share carries both the transcript and Group Chat passcodes, and the refusal doesn't say which failed.
  if (reason === 'wrongPasscode') {
    return {
      message: "This page's link has changed. Reload the page, then try again.",
      canRetry: false,
      canSend: false,
    };
  }
  return unpackErrorCopy(reason, botName);
}

/**
 * Where a passage sits inside one chunk's text, or null when the passage doesn't include that chunk. Positions are
 * kept inside the text, since a chunk hidden after the card was written comes back with no text.
 */
export function passageSpanIn(chunkId: string, textLength: number, passage: TranscriptPassageRef): TextSpan | null {
  if (!passage.chunkIds.includes(chunkId)) return null;
  const { range } = passage;
  const start = range?.startMessageId === chunkId ? range.startOffset : 0;
  const end = range?.endMessageId === chunkId ? range.endOffset : textLength;
  return { start: Math.min(start, textLength), end: Math.min(end, textLength) };
}

/** Cuts a chunk's text wherever the highlight or an underline starts or ends. */
export function splitChunkText(text: string, highlight: TextSpan | null, underlines: TextSpan[]): ChunkTextPiece[] {
  const spans = [highlight, ...underlines].filter((span): span is TextSpan => !!span && span.start < span.end);
  const cuts = [...new Set([0, text.length, ...spans.flatMap(({ start, end }) => [start, end])])].sort((a, b) => a - b);
  const covers = (span: TextSpan | null, position: number) => !!span && span.start <= position && position < span.end;
  return cuts.slice(0, -1).map((start, i) => ({
    text: text.slice(start, cuts[i + 1]),
    highlighted: covers(highlight, start),
    underlined: underlines.some((span) => covers(span, start)),
  }));
}

/** The passages behind the Private Chat cards among these messages. */
export const unpackedPassagesIn = (messages: PseudonymousMessage[]): UnpackedPassage[] =>
  messages.flatMap((message) => {
    const body = message.body;
    const isPassageCard = body?.type === 'unpack_explanation' && body.mode === 'passage';
    if (!isPassageCard || !message.id || !Array.isArray(body.chunkIds) || body.chunkIds.length === 0) return [];
    return [{ messageId: message.id, chunkIds: body.chunkIds, range: body.range }];
  });

/**
 * How many other people asked about the busiest chunk of a passage. A live count wins once it is higher than the
 * preview's. The participant counts in a chunk when the preview said `youAsked` or one of their own cards covers
 * it, since a card that posts after the preview still raises the live count.
 */
export function othersAskedCount(
  askCounts: UnpackAskCount[],
  liveCounts: Record<string, number>,
  ownAskChunkIds: string[] = [],
): number {
  return Math.max(
    0,
    ...askCounts.map(({ chunkId, count, youAsked }) => {
      const participantCounted = youAsked || ownAskChunkIds.includes(chunkId);
      return Math.max(count, liveCounts[chunkId] ?? 0) - (participantCounted ? 1 : 0);
    }),
  );
}

export const othersAskedLabel = (others: number) => (others === 1 ? '1 other asked' : `${others} others asked`);

/**
 * The visual's body, or null when the message isn't an Unpacker visual. Text is read as JSON only when its body type
 * is json: the server refuses card bodies from participants only in that case, so any other text could be a forgery.
 */
export function unpackVisualBody(message: PseudonymousMessage): UnpackVisualMessage | null {
  let body: unknown = message.body;
  if (typeof body === 'string') {
    if (message.bodyType !== 'json') return null;
    try {
      body = JSON.parse(body);
    } catch {
      return null;
    }
  }
  const isVisual = !!body && typeof body === 'object' && (body as { type?: unknown }).type === 'unpack_visual';
  return isVisual ? (body as UnpackVisualMessage) : null;
}

export const isUnpackVisual = (message: PseudonymousMessage): boolean => unpackVisualBody(message) !== null;

/** Each Unpacker visual among these messages, keyed by the ID of the card it belongs to. */
export function indexUnpackVisuals(messages: PseudonymousMessage[]): Map<string, PseudonymousMessage> {
  const visuals = new Map<string, PseudonymousMessage>();
  messages.forEach((message) => {
    const body = unpackVisualBody(message);
    if (body) visuals.set(body.sourceMessage, message);
  });
  return visuals;
}
