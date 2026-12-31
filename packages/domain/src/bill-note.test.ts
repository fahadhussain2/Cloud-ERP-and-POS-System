import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import cases from '../golden/bill-note.json';
import { billNote, MAX_BILL_NOTE } from './bill-note';
import { runGolden, type GoldenFile } from './testing/golden';

// The note on a bill (W2-75, D-184): the counter tidies what was typed and never refuses it, so a note can't stop a sale
// or its sync.

runGolden(cases as GoldenFile<string | null>, billNote);

it('half of an emoji goes: it is no character (a JSON file can’t hold one)', () => {
  expect(billNote('Car \ud83d ABC-123')).toBe('Car ABC-123');
  expect(billNote('\udc4d')).toBeNull();
});

describe('any text at all', () => {
  const any = fc.string({ unit: 'binary', maxLength: 300 });

  it('comes out as the database and the document can keep it, or as no note', () => {
    fc.assert(
      fc.property(any, (text) => {
        const note = billNote(text);
        if (note === null) return;
        expect(note.length).toBeGreaterThan(0);
        expect(note.length).toBeLessThanOrEqual(MAX_BILL_NOTE);
        expect(note).toBe(note.trim());
        // No control character, no line break and no half of a character.
        expect(note).not.toMatch(/[\p{Cc}\p{Cs}\u2028\u2029]/u);
      }),
    );
  });

  it('a note already tidied stays as it is', () => {
    fc.assert(
      fc.property(any, (text) => {
        const note = billNote(text);
        expect(billNote(note)).toBe(note);
      }),
    );
  });
});
