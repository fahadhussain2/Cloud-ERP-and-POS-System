import { describe, expect, it } from 'vitest';

import heldSteps from '../../domain/golden/held-step.json';
import { HeldStepV1 } from './documents';
import { PULL_DATASETS, SERVED_DATASETS } from './sync';

// A held bill's steps on the wire (family P, W2-71, D-180): every step the domain builds passes, a malformed one
// doesn't.

const built = heldSteps.cases.map((c) => c.expected as Record<string, unknown>);
const of = (kind: string, change: Record<string, unknown> = {}) => ({
  ...built.find((d) => d['kind'] === kind)!,
  ...change,
});

describe('HeldStepV1', () => {
  it('takes every step the domain builds', () => {
    expect(new Set(built.map((d) => d['kind']))).toEqual(
      new Set(['held', 'recalled', 'put_back', 'pick_list', 'billed', 'deleted']),
    );
    for (const d of built) expect(HeldStepV1.safeParse(d).success, String(d['kind'])).toBe(true);
  });

  it.each([
    ['another family', of('held', { family: 'S' })],
    ["another family's number", of('held', { number: 'C03-S000012' })],
    ['a hold that ends an opening but names no hold before it', of('held', { openingId: built[0]!['id'] })],
    ['a first hold with a hold before it', of('held', { baseId: built[0]!['id'] })],
    ['a label of 41 characters', of('held', { label: 'x'.repeat(41) })],
    ['no bill', of('held', { bill: undefined })],
    ['a recall that names no hold', of('recalled', { baseId: null })],
    ['a sale by its corrected number', of('billed', { saleNumber: 'C03-S000412-1' })],
    ['a reason nobody can choose', of('deleted', { reason: 'expired' })],
    ['"other" without a note', of('deleted', { reason: 'other', note: null })],
    ['nobody who approved the delete', of('deleted', { approvedBy: null })],
    ['a field it does not have', of('put_back', { reason: 'other' })],
    ['a kind it does not have', of('pick_list', { kind: 'expired' })],
  ])('refuses %s', (_name, step) => {
    expect(HeldStepV1.safeParse(step).success).toBe(false);
  });
});

describe('the held bills dataset', () => {
  it('is served to whoever asks for it', () => {
    expect(SERVED_DATASETS).toContain('held_bills');
    // Joins what every counter pulls with the counter code that stores it (part B).
    expect(PULL_DATASETS).not.toContain('held_bills');
  });
});
