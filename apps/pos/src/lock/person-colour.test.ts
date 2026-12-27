import { describe, expect, it } from 'vitest';

import { PERSON_COLOURS, personColour } from './person-colour';

// W2-67: a person keeps their colour. Ids grow with time (UUIDv7), and people who left stay in the counter's list.

const everyone = Array.from({ length: 20 }, (_, i) => ({ id: `0197-${String(i).padStart(2, '0')}` }));

describe('a person’s colour', () => {
  it('goes through all eight, then starts again', () => {
    expect(PERSON_COLOURS).toHaveLength(8);
    expect(new Set(everyone.slice(0, 8).map((u) => personColour(everyone, u.id))).size).toBe(8);
    expect(personColour(everyone, everyone[8]!.id)).toBe(PERSON_COLOURS[0]);
  });

  it('stays when somebody is added, and in whatever order the list comes', () => {
    const before = personColour(everyone.slice(0, 5), everyone[3]!.id);
    expect(personColour(everyone, everyone[3]!.id)).toBe(before);
    expect(personColour([...everyone].reverse(), everyone[3]!.id)).toBe(before);
  });

  it('white letters on it can be read: at least 4.5 to 1', () => {
    const light = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    for (const c of PERSON_COLOURS) expect(1.05 / (light(c) + 0.05), c).toBeGreaterThanOrEqual(4.5);
  });
});
