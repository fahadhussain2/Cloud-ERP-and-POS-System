// Whether nobody can be in the middle of something on this counter (D-173, POS spec §8): nobody is unlocked, and no
// pop-up is open. Set by the app as its screens change; read before a new version loads the page again (update.ts).

let unattended = false;

export const isUnattended = (): boolean => unattended;

export const setUnattended = (value: boolean): void => {
  unattended = value;
};
