import { displayVersionNote } from '../../utils/versionNote';

const legacy =
  'Refined from 3 conversations — folded 5 concepts into related ones to stay within 24; each is still listed under the concept it was folded into';
const current =
  'Refined from 3 conversations — grouped 5 concepts into related themes to stay within 24; each is still listed under the theme it was grouped into';

describe('displayVersionNote', () => {
  it('rewrites the legacy grouping phrase to the current wording', () => {
    expect(displayVersionNote(legacy)).toBe(current);
  });

  it('keeps singular nouns and the automatic count', () => {
    expect(displayVersionNote('x — folded 1 concept (1 grouped automatically) into related ones to stay within 24')).toBe(
      'x — grouped 1 concept (1 grouped automatically) into related themes to stay within 24',
    );
  });

  it('leaves current notes unchanged', () => {
    expect(displayVersionNote(current)).toBe(current);
  });

  it('leaves unrelated text, including other uses of the word, unchanged', () => {
    const quote = 'The group folded the proposal after folded 2 minutes of silence';
    expect(displayVersionNote(quote)).toBe(quote);
    expect(displayVersionNote('Generated from 4 messages in the event record')).toBe(
      'Generated from 4 messages in the event record',
    );
  });

  it('handles empty values', () => {
    expect(displayVersionNote(undefined)).toBe('');
    expect(displayVersionNote(null)).toBe('');
    expect(displayVersionNote('')).toBe('');
  });

  it('rewrites sentence-initial and differently cased legacy wording, keeping the capital', () => {
    expect(
      displayVersionNote(
        'Folded 5 concepts into related ones to stay within 24. Each is still listed under the concept it was folded into',
      ),
    ).toBe(
      'Grouped 5 concepts into related themes to stay within 24. Each is still listed under the theme it was grouped into',
    );
    expect(displayVersionNote('x — FOLDED 1 concept (1 Folded automatically) into related ones')).toBe(
      'x — Grouped 1 concept (1 grouped automatically) into related themes',
    );
  });
});
