import { expect, test } from '@playwright/test';

// For one CI run (D-179): a failed run uploads its pictures. The next commit removes this file.
test('the pictures are ready to be looked at and committed', () => {
  expect('taken').toBe('looked at');
});
