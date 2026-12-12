// The actions of a page's head (packages/ui's PageHeader, composed, not edited: D-127) stay at its end, on the right,
// also on a line of their own when they wrap under the title (W2-43, owner 2026-12-11). Put on the head's parent: the
// head's second box is its actions.
export const ACTIONS_END = '[&>header>div+div]:ms-auto [&>header>div+div]:justify-end';
