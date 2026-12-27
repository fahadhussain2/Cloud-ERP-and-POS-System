import { describe, expect, it } from 'vitest';

import { byCode, matching, moveTile } from './find-staff';

// W2-67, POS spec §5: finding yourself on the lock screen by typing, and the arrows over its rows of five.

const person = (id: string, fullName: string, shortCode: string | null) => ({ id, fullName, shortCode });
const STAFF = [
  person('a', 'Adnan Qureshi', '11'),
  person('b', 'Asif Khan', '12'),
  person('c', 'Kashif Raza', 'K1'),
  person('d', 'Tariq Mehmood', null),
];
const ids = (typed: string) => matching(STAFF, typed).map((u) => u.id);

describe('typing on the lock screen', () => {
  it('nothing typed: everybody', () => {
    expect(ids('')).toEqual(['a', 'b', 'c', 'd']);
    expect(ids('  ')).toEqual(['a', 'b', 'c', 'd']);
  });

  it('the first letters of any word of a name, or of the whole name', () => {
    expect(ids('a')).toEqual(['a', 'b']);
    expect(ids('KHA')).toEqual(['b']);
    expect(ids('k')).toEqual(['b', 'c']);
    expect(ids('tariq m')).toEqual(['d']);
    expect(ids('hif')).toEqual([]);
  });

  it('the first signs of a short code', () => {
    expect(ids('1')).toEqual(['a', 'b']);
    expect(ids('k1')).toEqual(['c']);
  });

  it('a whole short code names its person at once, in any case', () => {
    expect(byCode(STAFF, '12')?.id).toBe('b');
    expect(byCode(STAFF, ' k1 ')?.id).toBe('c');
    expect(byCode(STAFF, '1')).toBeUndefined();
    expect(byCode(STAFF, '')).toBeUndefined();
  });

  it('a code that another one goes on from waits for Enter', () => {
    const two = [person('x', 'Omar Farooq', '1'), person('y', 'Saad Hussain', '12')];
    expect(byCode(two, '1')).toBeUndefined();
    expect(byCode(two, '1', true)?.id).toBe('x');
    expect(byCode(two, '12')?.id).toBe('y');
  });
});

describe('the arrows over the tiles', () => {
  const all = (n: number) => Array.from({ length: n }, () => true);

  it('one person: they stay', () => {
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const)
      expect(moveTile(all(1), 0, key)).toBe(0);
  });

  it('left and right go through the rows and stop at both ends', () => {
    expect(moveTile(all(8), 4, 'ArrowRight')).toBe(5);
    expect(moveTile(all(8), 5, 'ArrowLeft')).toBe(4);
    expect(moveTile(all(8), 0, 'ArrowLeft')).toBe(0);
    expect(moveTile(all(8), 7, 'ArrowRight')).toBe(7);
  });

  it('up and down go to the tile above or below, though a short last row stands in the middle', () => {
    // 8 people: five, then three under the second, third and fourth.
    expect(moveTile(all(8), 1, 'ArrowDown')).toBe(5);
    expect(moveTile(all(8), 2, 'ArrowDown')).toBe(6);
    expect(moveTile(all(8), 0, 'ArrowDown')).toBe(5);
    expect(moveTile(all(8), 4, 'ArrowDown')).toBe(7);
    expect(moveTile(all(8), 6, 'ArrowUp')).toBe(2);
    expect(moveTile(all(8), 6, 'ArrowDown')).toBe(6);
    expect(moveTile(all(8), 2, 'ArrowUp')).toBe(2);
    // 13 people: three rows.
    expect(moveTile(all(13), 2, 'ArrowDown')).toBe(7);
    expect(moveTile(all(13), 7, 'ArrowDown')).toBe(11);
  });

  it('nobody chosen yet: the first', () => {
    expect(moveTile(all(8), -1, 'ArrowDown')).toBe(0);
    expect(moveTile([false, true, true], -1, 'ArrowRight')).toBe(1);
  });

  it('the tiles that typing has dimmed are passed over', () => {
    expect(moveTile([true, false, true], 0, 'ArrowRight')).toBe(2);
    expect(moveTile([true, false, false], 0, 'ArrowRight')).toBe(0);
    // Only the last of the second row is left bright.
    expect(moveTile([true, true, true, true, true, false, false, true], 0, 'ArrowDown')).toBe(7);
  });
});
