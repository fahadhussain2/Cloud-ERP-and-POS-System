import type { MouseEvent } from 'react';

/**
 * For a button the mouse presses while the keys are elsewhere (W2-59): the keys stay in the search or the bill lines, so
 * the next scan arrives, and a pop-up the button opens gives them back to the same place. Tab still reaches the button.
 */
export const keepKeys = { onMouseDown: (e: MouseEvent) => e.preventDefault() };
