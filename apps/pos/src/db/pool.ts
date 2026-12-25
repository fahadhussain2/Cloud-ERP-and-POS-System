import type { SAHPoolUtil, Sqlite3Static } from '@sqlite.org/sqlite-wasm';

/** The empty file the library makes and removes at every start, to try the browser's storage. */
const CHECK_FILE = '.opfs-sahpool-sync-check-';

/**
 * Opens the pool of files the counter's database lives in (opfs-sahpool, D-039), and never deletes one (rule 9, D-171).
 *
 * One window at a time can hold the files. When they can't be opened (a second window, or a page reloaded while its old
 * worker is still busy), the library deletes them all, to start afresh. Today's Chrome refuses that while someone holds
 * them, but the shop's Chrome 109 doesn't, and the setup and every bill not yet synced were gone. So this worker
 * refuses it, as today's Chrome does: the counter says that its database can't be opened, and opening it again finds
 * everything there.
 */
export function openPool(sqlite3: Sqlite3Static): Promise<SAHPoolUtil> {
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
  return sqlite3.installOpfsSAHPoolVfs({ name: 'erp-pos' });
}
