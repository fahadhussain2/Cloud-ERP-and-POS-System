/** Behind a person's initials, in white. No orange: that is what's chosen (D-174). */
export const PERSON_COLOURS = [
  '#1f6f73',
  '#2f65a8',
  '#6a4a9c',
  '#93406f',
  '#2f7046',
  '#80552a',
  '#56697b',
  '#a33a3a',
] as const;

/**
 * A person's own colour (W2-67): by their place among everybody this counter knows, in the order they were added (ids
 * grow with time). People who left stay in that list, so nobody's colour changes.
 */
export const personColour = (everyone: readonly { id: string }[], id: string): string =>
  PERSON_COLOURS[everyone.filter((u) => u.id < id).length % PERSON_COLOURS.length]!;
