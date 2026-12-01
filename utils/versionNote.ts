/* Version notes are stored text, and notes written by an earlier generator say "folded". Readers are
   never shown that word, so the known legacy phrases are rewritten to the current wording when a
   note is displayed. Stored data is untouched, and only these exact phrases are matched: any other
   text, including other uses of the word, passes through unchanged. */

const LEGACY_GROUPING =
  /folded (\d+) (concept|concepts)((?: \(\d+ (?:grouped automatically|folded automatically)\))?) into related ones( to stay within \d+)?/g;

const LEGACY_LISTED = /each is still listed under the concept it was folded into/g;

export const displayVersionNote = (note: string | null | undefined): string => {
  if (!note) return note ?? '';
  return note
    .replace(
      LEGACY_GROUPING,
      (_m, n: string, noun: string, forced: string, cap: string | undefined) =>
        `grouped ${n} ${noun}${forced.replace('folded automatically', 'grouped automatically')} into related themes${cap ?? ''}`,
    )
    .replace(LEGACY_LISTED, 'each is still listed under the theme it was grouped into');
};
