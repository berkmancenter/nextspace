import {
  countWords,
  indexUnpackVisuals,
  isUnpackVisual,
  nextTappedPassages,
  othersAskedCount,
  othersAskedLabel,
  passageChunkIds,
  passageLimitNote,
  passageSpanIn,
  isPassageTooLong,
  passageKey,
  previewOpening,
  shortenQuote,
  splitChunkText,
  unpackedPassagesIn,
  unpackErrorCopy,
  widenSelection,
  UNPACK_MAX_PASSAGE_CHARACTERS,
  UNPACK_QUOTE_MAX_WORDS,
} from '../../utils/unpackPassage';
import { PseudonymousMessage, UnpackExplanation } from '../../types.internal';

const chunks = [
  { id: 'c1', text: 'We built on the Caselaw Access Project. It has 6.7 million decisions.' },
  {
    id: 'c2',
    text: "The citation graph isn't scale-free. Precedential weight concentrates in a few circuits, then decays.",
  },
  { id: 'c3', text: 'and that has real consequences for lower courts' },
];

describe('widenSelection', () => {
  it('widens a selection inside one sentence to the whole sentence', () => {
    const text = chunks[1].text;
    const start = text.indexOf('weight');
    const end = text.indexOf('circuits') + 'circuits'.length;

    const widened = widenSelection(chunks, {
      startMessageId: 'c2',
      startOffset: start,
      endMessageId: 'c2',
      endOffset: end,
    });

    expect(widened).toEqual({
      quote: 'Precedential weight concentrates in a few circuits, then decays.',
      range: {
        startMessageId: 'c2',
        startOffset: text.indexOf('Precedential'),
        endMessageId: 'c2',
        endOffset: text.length,
      },
    });
  });

  it('widens to the whole chunk when the chunk has no sentence punctuation', () => {
    const widened = widenSelection(chunks, {
      startMessageId: 'c3',
      startOffset: 9,
      endMessageId: 'c3',
      endOffset: 13,
    });

    expect(widened?.quote).toBe('and that has real consequences for lower courts');
    expect(widened?.range).toEqual({
      startMessageId: 'c3',
      startOffset: 0,
      endMessageId: 'c3',
      endOffset: chunks[2].text.length,
    });
  });

  it('joins the pieces of a selection that runs across chunks with a space', () => {
    const widened = widenSelection(chunks, {
      startMessageId: 'c1',
      startOffset: chunks[0].text.indexOf('million'),
      endMessageId: 'c2',
      endOffset: 'The citation'.length,
    });

    expect(widened?.quote).toBe("It has 6.7 million decisions. The citation graph isn't scale-free.");
    expect(widened?.range.startMessageId).toBe('c1');
    expect(widened?.range.endMessageId).toBe('c2');
  });

  it('gives the same range for two overlapping selections in one sentence', () => {
    const text = chunks[1].text;
    const first = widenSelection(chunks, {
      startMessageId: 'c2',
      startOffset: text.indexOf('weight'),
      endMessageId: 'c2',
      endOffset: text.indexOf('few'),
    });
    const second = widenSelection(chunks, {
      startMessageId: 'c2',
      startOffset: text.indexOf('concentrates'),
      endMessageId: 'c2',
      endOffset: text.indexOf('decays'),
    });

    expect(first?.range).toEqual(second?.range);
  });

  it('returns null when a chunk is not on the page', () => {
    expect(
      widenSelection(chunks, { startMessageId: 'missing', startOffset: 0, endMessageId: 'c2', endOffset: 4 }),
    ).toBeNull();
  });

  it('returns null when the selection holds no words', () => {
    expect(widenSelection(chunks, { startMessageId: 'c2', startOffset: 5, endMessageId: 'c2', endOffset: 5 })).toBeNull();
  });

  // The server widens with the same rules (llm_engine src/agents/eventAssistant/unpackPassage.ts). If these
  // quotes differ from the server's, the instant quote changes when the preview arrives.
  it.each([
    ['a title before a name', 'Dr. Patel studies courts. She found a pattern.', 'Patel', 'Dr. Patel studies courts.'],
    ['initials', 'The U.S. Supreme Court agreed. Lower courts did not.', 'Supreme', 'The U.S. Supreme Court agreed.'],
    ['a decimal number', 'It has 6.7 million decisions. Most are short.', 'million', 'It has 6.7 million decisions.'],
    ['versus', 'Smith vs. Jones changed that. Then came appeals.', 'Jones', 'Smith vs. Jones changed that.'],
    ['"e.g."', 'Some cities, e.g. Paris, cap rents. Others do not.', 'cap rents', 'Some cities, e.g. Paris, cap rents.'],
    ['"i.e."', 'One owner, i.e. Bob, signs off. Then it ships.', 'signs off', 'One owner, i.e. Bob, signs off.'],
    ['"cf."', 'Read the ruling, cf. Marbury on review. Then compare.', 'ruling', 'Read the ruling, cf. Marbury on review.'],
  ])('keeps the sentence whole after %s', (_case, text, word, quote) => {
    const at = text.indexOf(word);

    const widened = widenSelection([{ id: 't', text }], {
      startMessageId: 't',
      startOffset: at,
      endMessageId: 't',
      endOffset: at + word.length,
    });

    expect(widened?.quote).toBe(quote);
  });

  it('widens to the whole chunk in browsers without sentence splitting', () => {
    const segmenter = Intl.Segmenter;
    // Firefox before 125 and Safari before 14.1 have no Intl.Segmenter.
    Object.defineProperty(Intl, 'Segmenter', { value: undefined, configurable: true, writable: true });
    try {
      jest.isolateModules(() => {
        const { widenSelection: widenWithoutSegmenter } = require('../../utils/unpackPassage');
        const text = chunks[1].text;

        const widened = widenWithoutSegmenter(chunks, {
          startMessageId: 'c2',
          startOffset: text.indexOf('weight'),
          endMessageId: 'c2',
          endOffset: text.indexOf('few'),
        });

        expect(widened?.quote).toBe(text);
      });
    } finally {
      Object.defineProperty(Intl, 'Segmenter', { value: segmenter, configurable: true, writable: true });
    }
  });
});

describe('passageKey', () => {
  it('names a range by its chunks and positions', () => {
    expect(passageKey({ startMessageId: 'c1', startOffset: 4, endMessageId: 'c2', endOffset: 9 })).toBe('c1:4-c2:9');
  });
});

describe('countWords', () => {
  it('counts words separated by any whitespace', () => {
    expect(countWords('  the citation\ngraph  ')).toBe(3);
  });

  it('counts nothing in blank text', () => {
    expect(countWords('   ')).toBe(0);
  });
});

describe('isPassageTooLong', () => {
  it('allows a passage at the limit', () => {
    expect(isPassageTooLong('a'.repeat(UNPACK_MAX_PASSAGE_CHARACTERS))).toBe(false);
  });

  it('refuses a passage over the limit', () => {
    expect(isPassageTooLong('a'.repeat(UNPACK_MAX_PASSAGE_CHARACTERS + 1))).toBe(true);
  });
});

describe('previewOpening', () => {
  it('shows the first two sentences and marks that more follows', () => {
    expect(previewOpening('One thing happened. Then another. And a third.')).toBe('One thing happened. Then another.…');
  });

  it('shows the whole text with no mark when it is two sentences or fewer', () => {
    expect(previewOpening('One thing happened. Then another.')).toBe('One thing happened. Then another.');
  });

  it('does not end the preview at a title before a name', () => {
    expect(previewOpening('Dr. Patel says courts cite a few circuits. That fades. It also matters.')).toBe(
      'Dr. Patel says courts cite a few circuits. That fades.…',
    );
  });

  it('shows only the first sentence when two would make the preview too long', () => {
    const long = `Word ${'word '.repeat(40).trim()}.`;

    expect(previewOpening(`${long} ${long} ${long}`)).toBe(`${long}…`);
  });
});

describe('shortenQuote', () => {
  const words = (count: number) => Array.from({ length: count }, (_, index) => `word${index + 1}`).join(' ');

  it('leaves a quote at the word limit as it is', () => {
    expect(shortenQuote(words(UNPACK_QUOTE_MAX_WORDS))).toBe(words(UNPACK_QUOTE_MAX_WORDS));
  });

  it('cuts a longer quote after its last whole word and marks the cut', () => {
    expect(shortenQuote(words(UNPACK_QUOTE_MAX_WORDS + 5))).toBe(`${words(UNPACK_QUOTE_MAX_WORDS)}…`);
  });

  it('drops punctuation left at the cut, so the ellipsis follows a word', () => {
    const quote = `${words(UNPACK_QUOTE_MAX_WORDS - 1)} end, and more words follow.`;

    expect(shortenQuote(quote)).toBe(`${words(UNPACK_QUOTE_MAX_WORDS - 1)} end…`);
  });

  it('drops a dash standing alone at the cut', () => {
    const quote = `${words(UNPACK_QUOTE_MAX_WORDS - 1)} — and more words follow.`;

    expect(shortenQuote(quote)).toBe(`${words(UNPACK_QUOTE_MAX_WORDS - 1)}…`);
  });

  it.each(['50%', "students'", 'C++'])('keeps %s whole when it is the last word before the cut', (lastWord) => {
    const quote = `${words(UNPACK_QUOTE_MAX_WORDS - 1)} ${lastWord} and more words follow.`;

    expect(shortenQuote(quote)).toBe(`${words(UNPACK_QUOTE_MAX_WORDS - 1)} ${lastWord}…`);
  });

  it('counts words across line breaks and repeated spaces', () => {
    expect(shortenQuote('one\n two   three', 2)).toBe('one two…');
  });
});

describe('passageChunkIds', () => {
  it('lists every chunk from the start of a selection to its end', () => {
    expect(passageChunkIds(chunks, { startMessageId: 'c1', startOffset: 3, endMessageId: 'c3', endOffset: 4 })).toEqual([
      'c1',
      'c2',
      'c3',
    ]);
  });

  it('leaves out chunks with no words, since they add nothing to the passage', () => {
    const withSilence = [chunks[0], { id: 'quiet', text: '  ' }, chunks[1]];

    expect(passageChunkIds(withSilence, { startMessageId: 'c1', startOffset: 0, endMessageId: 'c2', endOffset: 4 })).toEqual(
      ['c1', 'c2'],
    );
  });

  it('lists nothing when a chunk is no longer on the page', () => {
    expect(passageChunkIds(chunks, { startMessageId: 'gone', startOffset: 0, endMessageId: 'c2', endOffset: 4 })).toEqual(
      [],
    );
  });
});

describe('nextTappedPassages', () => {
  const order = ['a', 'b', 'c', 'd', 'e'];

  it('selects the first passage tapped', () => {
    expect(nextTappedPassages([], 'c', order)).toEqual({ ids: ['c'], overLimit: false });
  });

  it.each([
    ['after', 'd', ['c', 'd']],
    ['before', 'b', ['b', 'c']],
  ])('adds the passage right %s the selected one, in spoken order', (_side, tapped, expected) => {
    expect(nextTappedPassages(['c'], tapped, order)).toEqual({ ids: expected, overLimit: false });
  });

  it('starts a new selection when the tapped passage is not next to the selection', () => {
    expect(nextTappedPassages(['b', 'c'], 'e', order)).toEqual({ ids: ['e'], overLimit: false });
  });

  it.each(['a', 'd'])('keeps the selection and flags the limit when %s would make one passage too many', (tapped) => {
    expect(nextTappedPassages(['b', 'c'], tapped, order)).toEqual({ ids: ['b', 'c'], overLimit: true });
  });

  it('unselects a selected passage that is tapped again', () => {
    expect(nextTappedPassages(['b', 'c'], 'b', order)).toEqual({ ids: ['c'], overLimit: false });
    expect(nextTappedPassages(['c'], 'c', order)).toEqual({ ids: [], overLimit: false });
  });

  it('starts over from the tapped passage when the selection is no longer on the page', () => {
    expect(nextTappedPassages(['gone'], 'b', order)).toEqual({ ids: ['b'], overLimit: false });
  });
});

describe('passageLimitNote', () => {
  it('names the limit and suggests other ways to get the explanation', () => {
    expect(passageLimitNote('Berkie')).toEqual({
      title: 'Berkie can unpack up to 2 passages at a time.',
      detail: 'Unpack these first, then pick the next ones. Or ask Berkie about any part of the talk in your Private Chat.',
    });
  });
});

describe('unpackErrorCopy', () => {
  it('asks for a shorter passage when the selection is too long, and blocks sending it', () => {
    expect(unpackErrorCopy('selectionTooLong', 'Berkie')).toEqual({
      message: 'Select a shorter passage.',
      canRetry: false,
      canSend: false,
    });
  });

  it('explains the passage limit when the server refuses too many passages, and blocks sending', () => {
    expect(unpackErrorCopy('tooManyPassages', 'Juniper')).toEqual({
      message:
        'Juniper can unpack up to 2 passages at a time. Unpack these first, then pick the next ones. Or ask Juniper about any part of the talk in your Private Chat.',
      canRetry: false,
      canSend: false,
    });
  });

  it('offers to try again when the AI call failed, and still lets the participant send', () => {
    expect(unpackErrorCopy('unpackFailed', 'Berkie')).toEqual({
      message: "Berkie couldn't unpack this just now.",
      canRetry: true,
      canSend: true,
    });
  });

  it.each(['chunkNotInTranscript', 'offsetPastEnd', 'selectionBackwards'] as const)(
    'asks the participant to select again when the server refuses the selection (%s)',
    (reason) => {
      expect(unpackErrorCopy(reason, 'Berkie')).toEqual({
        message: "Berkie couldn't read that selection. Try selecting it again.",
        canRetry: false,
        canSend: false,
      });
    },
  );

  it('falls back to a general message when there is no reason', () => {
    expect(unpackErrorCopy(undefined, 'Berkie')).toEqual({
      message: 'Something went wrong. Try again.',
      canRetry: true,
      canSend: true,
    });
  });

  it.each(['rateLimited', 'unpackerOff', 'noAssistant', 'noPrivateChat', 'wrongPasscode'] as const)(
    'has a message for %s',
    (reason) => {
      expect(unpackErrorCopy(reason, 'Berkie').message).not.toBe('Something went wrong. Try again.');
    },
  );

  it("names the event's assistant", () => {
    expect(unpackErrorCopy('unpackFailed', 'Juniper').message).toBe("Juniper couldn't unpack this just now.");
    expect(unpackErrorCopy('noPrivateChat', 'Juniper').message).toContain('Juniper');
  });

  it('lets the participant send again once a rate limit has passed', () => {
    expect(unpackErrorCopy('rateLimited', 'Berkie').canSend).toBe(true);
  });

  it('asks for a reload when the transcript passcode is refused, and blocks sending', () => {
    expect(unpackErrorCopy('wrongPasscode', 'Berkie')).toEqual({
      message: "This page's transcript link has changed. Reload the page, then try again.",
      canRetry: false,
      canSend: false,
    });
  });

  it('says the event is locked when the server refuses to post, and blocks sending', () => {
    expect(unpackErrorCopy('eventLocked', 'Berkie')).toEqual({
      message: "This event is locked, so Berkie can't post to your Private Chat.",
      canRetry: false,
      canSend: false,
    });
  });
});

describe('passageSpanIn', () => {
  const range = { startMessageId: 'c1', startOffset: 4, endMessageId: 'c3', endOffset: 7 };
  const passage = { chunkIds: ['c1', 'c2', 'c3'], range };

  it('starts at the start position in the first chunk and runs to its end', () => {
    expect(passageSpanIn('c1', 20, passage)).toEqual({ start: 4, end: 20 });
  });

  it('covers a chunk in the middle whole', () => {
    expect(passageSpanIn('c2', 12, passage)).toEqual({ start: 0, end: 12 });
  });

  it('stops at the end position in the last chunk', () => {
    expect(passageSpanIn('c3', 30, passage)).toEqual({ start: 0, end: 7 });
  });

  it('covers every chunk whole without a range', () => {
    expect(passageSpanIn('c2', 12, { chunkIds: ['c2'] })).toEqual({ start: 0, end: 12 });
  });

  it('leaves out a chunk the passage does not name', () => {
    expect(passageSpanIn('c4', 12, passage)).toBeNull();
  });

  it('keeps positions inside a chunk whose saved text got shorter', () => {
    expect(passageSpanIn('c3', 5, passage)).toEqual({ start: 0, end: 5 });
  });
});

describe('splitChunkText', () => {
  it('returns the whole text as one plain piece with nothing to mark', () => {
    expect(splitChunkText('Hello world', null, [])).toEqual([
      { text: 'Hello world', highlighted: false, underlined: false },
    ]);
  });

  it('splits at the edges of a highlight and an overlapping underline', () => {
    expect(splitChunkText('Hello big world', { start: 6, end: 15 }, [{ start: 0, end: 9 }])).toEqual([
      { text: 'Hello ', highlighted: false, underlined: true },
      { text: 'big', highlighted: true, underlined: true },
      { text: ' world', highlighted: true, underlined: false },
    ]);
  });

  it('ignores empty spans', () => {
    expect(splitChunkText('Hello', { start: 2, end: 2 }, [])).toEqual([
      { text: 'Hello', highlighted: false, underlined: false },
    ]);
  });
});

describe('unpackedPassagesIn', () => {
  const range = { startMessageId: 'c1', startOffset: 0, endMessageId: 'c1', endOffset: 5 };
  const message = (id: string, body: unknown) => ({ id, body }) as never;

  it("lists each passage card's chunks and positions, keyed by the card", () => {
    const cards = [message('card-1', { type: 'unpack_explanation', mode: 'passage', chunkIds: ['c1'], range })];

    expect(unpackedPassagesIn(cards)).toEqual([{ messageId: 'card-1', chunkIds: ['c1'], range }]);
  });

  it('leaves out other messages and cards with no chunks', () => {
    const messages = [
      message('text', 'Hello'),
      message('summary', { type: 'catch_up_summary', chunkIds: ['c1'] }),
      message('empty', { type: 'unpack_explanation', mode: 'passage' }),
    ];

    expect(unpackedPassagesIn(messages)).toEqual([]);
  });
});

describe('othersAskedCount', () => {
  it('leaves the participant out of a chunk they asked about themselves', () => {
    expect(othersAskedCount([{ chunkId: 'c1', count: 3, youAsked: true }], {})).toBe(2);
    expect(othersAskedCount([{ chunkId: 'c1', count: 3, youAsked: false }], {})).toBe(3);
  });

  it('leaves the participant out of a chunk their own card covers, even when the preview came before it', () => {
    const beforeOwnCard = [{ chunkId: 'c1', count: 0, youAsked: false }];

    expect(othersAskedCount(beforeOwnCard, { c1: 1 }, ['c1'])).toBe(0);
    expect(othersAskedCount(beforeOwnCard, { c1: 3 }, ['c1'])).toBe(2);
  });

  it('leaves the participant out only once when the preview and their own card both count them', () => {
    expect(othersAskedCount([{ chunkId: 'c1', count: 3, youAsked: true }], {}, ['c1'])).toBe(2);
  });

  it('takes the higher of the preview count and the live one', () => {
    expect(othersAskedCount([{ chunkId: 'c1', count: 1, youAsked: false }], { c1: 2 })).toBe(2);
    expect(othersAskedCount([{ chunkId: 'c1', count: 2, youAsked: false }], { c1: 1 })).toBe(2);
  });

  it('gives the busiest chunk of a passage that spans two', () => {
    const askCounts = [
      { chunkId: 'c1', count: 1, youAsked: false },
      { chunkId: 'c2', count: 3, youAsked: true },
    ];

    expect(othersAskedCount(askCounts, { c1: 4 })).toBe(4);
  });

  it('is 0 when nobody else asked', () => {
    expect(othersAskedCount([], {})).toBe(0);
    expect(othersAskedCount([{ chunkId: 'c1', count: 1, youAsked: true }], {})).toBe(0);
  });
});

describe('othersAskedLabel', () => {
  it('says how many others asked', () => {
    expect(othersAskedLabel(1)).toBe('1 other asked');
    expect(othersAskedLabel(2)).toBe('2 others asked');
  });
});

describe('Unpacker visuals', () => {
  const message = (id: string, body: unknown, bodyType = 'multimodal'): PseudonymousMessage =>
    ({ id, body, bodyType, fromAgent: true, pseudonym: 'Berkie' }) as PseudonymousMessage;
  const visualBody = (sourceMessage: string) => ({
    type: 'unpack_visual',
    sourceMessage,
    status: 'failed',
    text: "The assistant couldn't draw a visual for the explanation above.",
  });

  it('tells a visual apart from other messages, whether its body arrived parsed or as JSON text', () => {
    expect(isUnpackVisual(message('v1', visualBody('card-1')))).toBe(true);
    expect(isUnpackVisual(message('v2', JSON.stringify(visualBody('card-1')), 'json'))).toBe(true);
    expect(isUnpackVisual(message('m1', { type: 'unpack_explanation' }, 'json'))).toBe(false);
    expect(isUnpackVisual(message('m2', 'hello', 'text'))).toBe(false);
  });

  // The server only refuses card bodies from clients when they are objects or JSON-typed text
  it.each(['text', 'multimodal', undefined])(
    'ignores a visual written as plain text with body type %s, which any participant can post',
    (bodyType) => {
      const forged = { ...message('f1', JSON.stringify(visualBody('card-1'))), bodyType } as PseudonymousMessage;

      expect(isUnpackVisual(forged)).toBe(false);
      expect(indexUnpackVisuals([forged]).size).toBe(0);
    },
  );

  it('finds each card its visual by the card ID', () => {
    const first = message('v1', visualBody('card-1'));
    const second = message('v2', visualBody('card-2'));

    const visuals = indexUnpackVisuals([first, message('m1', 'hello', 'text'), second]);

    expect(visuals.get('card-1')).toBe(first);
    expect(visuals.get('card-2')).toBe(second);
    expect(visuals.size).toBe(2);
  });
});
