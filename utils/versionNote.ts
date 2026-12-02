/* Version notes are stored text, and notes written by an earlier generator say "folded". Readers are
   never shown that word, so the known legacy phrases are rewritten to the current wording when a
   note is displayed. Stored data is untouched. Matching ignores case (a note, or a sentence in it,
   may begin with the phrase) and the replacement keeps the capital of its first letter. Any other
   text, including other uses of the word, passes through unchanged. */

const LEGACY_GROUPING =
  /\bfolded (\d+) (concepts?)((?: \(\d+ (?:grouped|folded) automatically\))?) into related ones( to stay within \d+)?/gi;

const LEGACY_LISTED = /\beach is still listed under the concept it was folded into/gi;

const matchCase = (original: string, replacement: string): string =>
  original[0] === original[0].toUpperCase() ? replacement[0].toUpperCase() + replacement.slice(1) : replacement;

export const displayVersionNote = (note: string | null | undefined): string => {
  if (!note) return note ?? '';
  return note
    .replace(LEGACY_GROUPING, (m, n: string, noun: string, forced: string, cap: string | undefined) =>
      matchCase(
        m,
        `grouped ${n} ${noun}${forced.replace(/folded automatically/i, 'grouped automatically')} into related themes${cap ?? ''}`,
      ),
    )
    .replace(LEGACY_LISTED, (m) => matchCase(m, 'each is still listed under the theme it was grouped into'));
};
