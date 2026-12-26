import type { SAHPoolUtil, Sqlite3Static } from '@sqlite.org/sqlite-wasm';

/** The empty file the library makes and removes at every start, to try the browser's storage. */
const CHECK_FILE = '.opfs-sahpool-sync-check-';
/** How long the page before may take to let go of the files (W2-65), and how often they are tried meanwhile. */
const WAIT_MS = 10_000;
const TRY_EVERY_MS = 250;

/**
 * Opens the pool of files the counter's database lives in (opfs-sahpool, D-039), and never deletes one (rule 9, D-171).
 *
 * One window at a time can hold the files. When they can't be opened (a second window, or a page reloaded while its old
 * worker is still busy), the library deletes them all, to start afresh. Today's Chrome refuses that while someone holds
 * them, but the shop's Chrome 109 doesn't, and the setup and every bill not yet synced were gone. So this worker
 * refuses it, as today's Chrome does: the counter says that its database can't be opened, and opening it again finds
 * everything there.
 *
 * A page that loads again, as for a new version, comes while the old one still lets go of the files. So a file that is
 * held is tried again for a while (W2-65). The library never hears of it: once it has failed, it can't start a second
 * time in the same worker, with `forceReinitIfPreviouslyFailed` neither.
 */
export function openPool(sqlite3: Sqlite3Static, waitMs = WAIT_MS): Promise<SAHPoolUtil> {
  // Missing in a browser too old for this storage: the library then says so itself.
  if ('FileSystemDirectoryHandle' in globalThis) {
    const files = FileSystemDirectoryHandle.prototype;
    const remove = Object.getOwnPropertyDescriptor(files, 'removeEntry')?.value as typeof files.removeEntry;
    files.removeEntry = function (name, options) {
      return name.startsWith(CHECK_FILE)
        ? remove.call(this, name, options)
        : Promise.reject(
            new DOMException('the counter never deletes its files', 'NoModificationAllowedError'),
          );
    };
  }
  if ('FileSystemFileHandle' in globalThis) {
    const file = FileSystemFileHandle.prototype;
    const hold = Object.getOwnPropertyDescriptor(file, 'createSyncAccessHandle')?.value as
      typeof file.createSyncAccessHandle | undefined;
    const until = performance.now() + waitMs;
    if (hold)
      file.createSyncAccessHandle = async function () {
        for (;;) {
          try {
            return await hold.call(this);
          } catch (err) {
            const held = (err as DOMException).name === 'NoModificationAllowedError';
            if (!held || performance.now() >= until) throw err;
            await new Promise((again) => setTimeout(again, TRY_EVERY_MS));
          }
        }
      };
  }
  return sqlite3.installOpfsSAHPoolVfs({ name: 'erp-pos' });
}
