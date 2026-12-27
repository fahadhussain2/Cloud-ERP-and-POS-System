import type { StaffUser } from '../unlock/unlock';

// Finding yourself on the lock screen (W2-67, POS spec §5): typing anywhere, and the arrows over the tiles.

type Named = Pick<StaffUser, 'id' | 'fullName' | 'shortCode'>;

/** Tiles in a row; a shorter last row stands in the middle. */
export const PER_ROW = 5;

const plain = (text: string) => text.trim().toLocaleLowerCase();

/** Whose short code or name (any word of it, or the whole) begins with what was typed; everybody when nothing was. */
export function matching<P extends Named>(staff: readonly P[], typed: string): P[] {
  const text = plain(typed);
  if (text === '') return [...staff];
  return staff.filter((u) => {
    const name = plain(u.fullName);
    return (
      (u.shortCode !== null && plain(u.shortCode).startsWith(text)) ||
      name.startsWith(text) ||
      name.split(/\s+/).some((word) => word.startsWith(text))
    );
  });
}

/** The person a whole short code names. One that another code goes on from (1 and 12) waits for Enter. */
export function byCode<P extends Named>(staff: readonly P[], typed: string, entered = false): P | undefined {
  const text = plain(typed);
  if (text === '') return undefined;
  const codes = staff.filter((u) => u.shortCode !== null && plain(u.shortCode).startsWith(text));
  const exact = codes.find((u) => plain(u.shortCode!) === text);
  return entered || codes.length === 1 ? exact : undefined;
}

const MOVES = { ArrowLeft: 0, ArrowRight: 0, ArrowUp: 0, ArrowDown: 0 };
export type Arrow = keyof typeof MOVES;
export const isArrow = (key: string): key is Arrow => key in MOVES;

/**
 * Where an arrow goes from tile `at` (-1: nobody is chosen yet), among those that are `bright`: left and right along the
 * rows, up and down to the nearest tile of the next row that has one. It stays where it is when there is none.
 */
export function moveTile(bright: readonly boolean[], at: number, key: Arrow): number {
  if (at < 0) return bright.indexOf(true);
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const by = key === 'ArrowRight' ? 1 : -1;
    for (let i = at + by; i >= 0 && i < bright.length; i += by) if (bright[i]) return i;
    return at;
  }
  /** How far from the start of the rows a tile stands, in halves of a tile. */
  const place = (i: number) => {
    const start = i - (i % PER_ROW);
    return 2 * (i - start) + PER_ROW - Math.min(PER_ROW, bright.length - start);
  };
  const by = key === 'ArrowDown' ? 1 : -1;
  for (let row = Math.floor(at / PER_ROW) + by; row >= 0 && row * PER_ROW < bright.length; row += by) {
    const tiles = bright
      .map((lit, i) => ({ lit, i }))
      .filter(({ lit, i }) => lit && Math.floor(i / PER_ROW) === row)
      .sort((a, b) => Math.abs(place(a.i) - place(at)) - Math.abs(place(b.i) - place(at)));
    if (tiles[0]) return tiles[0].i;
  }
  return at;
}
