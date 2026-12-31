// The note on a bill (W2-75, D-184, POS spec §10): what the customer asked for or should know, typed at the counter and
// printed on the bill. Free text that is never searched, never counted and never refused: it is tidied into one
// paragraph, by the counter when the bill is held or finalized and by the back office when it is corrected.

/** The longest note, in characters as the boxes count them (UTF-16 units). */
export const MAX_BILL_NOTE = 200;

/** The note as it is kept and printed, or null when there is none. Tidying it again changes nothing. */
export function billNote(text: string | null | undefined): string | null {
  const line = (text ?? '')
    .replace(/\u0085/g, ' ')
    // Control characters that aren't spaces, and halves of a character: the database can't keep them.
    .replace(/[^\P{Cc}\s]|\p{Cs}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  const cut = line.slice(0, MAX_BILL_NOTE);
  // A character of two units is never cut in half.
  const note = (/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut).trimEnd();
  return note === '' ? null : note;
}

/** `note` on a document only when there is one, so a bill without a note reads as it always did. */
export const noteBlock = (text: string | null | undefined): { note?: string } => {
  const note = billNote(text);
  return note === null ? {} : { note };
};
