import type { SAHPoolUtil, Sqlite3Static } from '@sqlite.org/sqlite-wasm';

/** Opens the pool of files the counter's database lives in (opfs-sahpool, D-039). One window at a time can hold it. */
export function openPool(sqlite3: Sqlite3Static): Promise<SAHPoolUtil> {
  return sqlite3.installOpfsSAHPoolVfs({ name: 'erp-pos' });
}
