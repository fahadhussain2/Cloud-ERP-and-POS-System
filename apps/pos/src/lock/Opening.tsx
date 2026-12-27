import { useCallback, useEffect, useState } from 'react';

import blurred from './disc-blurred.webp';

// How the counter opens (W2-67, D-175): the lock screen's blurred picture lies over it for a moment, then clears while
// the counter comes forward. Only opacity and scale move, which an old PC does without drawing anything again. It lies
// there for show: keys, scans and clicks go to the counter from the start.

/** The picture waits until the counter has been drawn once, but never longer than this. */
const DRAWN_WITHIN_MS = 200;
/** As long as the movement in styles.css; then the picture is gone, whether an animation ended or not. */
const CLEARS_IN_MS = 800;

export type OpeningStage = 'held' | 'clearing' | null;

const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export function useOpening(): { stage: OpeningStage; open: () => void; stop: () => void } {
  const [stage, setStage] = useState<OpeningStage>(null);
  useEffect(() => {
    if (stage === null) return;
    if (stage === 'clearing') {
      const timer = window.setTimeout(() => setStage(null), CLEARS_IN_MS);
      return () => window.clearTimeout(timer);
    }
    const clear = () => setStage('clearing');
    // The second frame begins once the first is on the screen.
    let frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(clear);
    });
    const timer = window.setTimeout(clear, DRAWN_WITHIN_MS);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [stage]);
  const open = useCallback(() => setStage(calm() ? null : 'held'), []);
  const stop = useCallback(() => setStage(null), []);
  return { stage, open, stop };
}

export const Opening = ({ stage }: { stage: 'held' | 'clearing' }) => (
  <div
    aria-hidden
    data-slot="opening"
    data-stage={stage}
    className="lock-over pointer-events-none fixed inset-0 z-40 overflow-hidden bg-white"
  >
    <img src={blurred} alt="" className="lock-picture" />
  </div>
);
