// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import type { Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openPool } from './pool';

// W2-63: a counter keeps its database when a second window, or the same page reloaded while its old worker is still
// busy, can't open it. The storage library then deletes the files. Today's Chrome refuses that while another window
// holds them; Chrome 109, the last one for Windows 7, lets it through (tested on 25 Dec 2026), and the setup and every
// bill not yet synced are gone. The real library runs here on a small OPFS that deletes as Chrome 109 does.

class Handle {}
class FileHandle extends Handle {
  readonly kind = 'file';
  bytes = new Uint8Array(0);
  held = false;
  createSyncAccessHandle() {
    if (this.held)
      return Promise.reject(new DOMException('another access handle is open', 'NoModificationAllowedError'));
    this.held = true;
    return Promise.resolve({
      getSize: () => this.bytes.length,
      truncate: (size: number) => {
        const next = new Uint8Array(size);
        next.set(this.bytes.subarray(0, size));
        this.bytes = next;
      },
      read: (into: Uint8Array | Uint32Array, { at = 0 } = {}) => {
        const part = this.bytes.subarray(at, at + into.byteLength);
        new Uint8Array(into.buffer, into.byteOffset, into.byteLength).set(part);
        return part.length;
      },
      write: (from: Uint8Array | Uint32Array, { at = 0 } = {}) => {
        const part = new Uint8Array(from.buffer, from.byteOffset, from.byteLength);
        if (at + part.length > this.bytes.length) {
          const next = new Uint8Array(at + part.length);
          next.set(this.bytes);
          this.bytes = next;
        }
        this.bytes.set(part, at);
        return part.length;
      },
      flush: () => {},
      close: () => {
        this.held = false;
      },
    });
  }
}
class DirectoryHandle extends Handle {
  readonly kind = 'directory';
  readonly entries = new Map<string, FileHandle | DirectoryHandle>();
  getDirectoryHandle(name: string) {
    if (!this.entries.has(name)) this.entries.set(name, new DirectoryHandle());
    return Promise.resolve(this.entries.get(name));
  }
  getFileHandle(name: string) {
    if (!this.entries.has(name)) this.entries.set(name, new FileHandle());
    return Promise.resolve(this.entries.get(name));
  }
  declare removeEntry: (name: string) => Promise<void>;
  [Symbol.iterator]() {
    return [...this.entries][Symbol.iterator]();
  }
}
/** As on Chrome 109: gone, whoever holds it. */
function removeEntry(this: DirectoryHandle, name: string) {
  this.entries.delete(name);
  return Promise.resolve();
}
const fileCount = (d: DirectoryHandle): number =>
  [...d.entries.values()].reduce((n, h) => n + (h instanceof FileHandle ? 1 : fileCount(h)), 0);

/** Each window has its own copy of the browser's classes: nothing another one did to them counts there. */
const openFile = Object.getOwnPropertyDescriptor(FileHandle.prototype, 'createSyncAccessHandle')!;

/** The library as one window's worker loads it: its own copy, so two windows share nothing but the files. */
let copies = 0;
const newWindow = async (): Promise<Sqlite3Static> => {
  DirectoryHandle.prototype.removeEntry = removeEntry;
  Object.defineProperty(FileHandle.prototype, 'createSyncAccessHandle', openFile);
  const dir = dirname(createRequire(import.meta.url).resolve('@sqlite.org/sqlite-wasm'));
  const url = `${pathToFileURL(join(dir, 'index.mjs')).href}?window=${(copies += 1)}`;
  const { default: init } = (await import(/* @vite-ignore */ url)) as {
    default: (options: object) => Promise<Sqlite3Static>;
  };
  return init({ wasmBinary: await readFile(join(dir, 'sqlite3.wasm')), print() {}, printErr() {} });
};

describe('the counter’s database files (W2-63)', () => {
  let disk: DirectoryHandle;
  beforeEach(() => {
    disk = new DirectoryHandle();
    vi.stubGlobal('FileSystemHandle', Handle);
    vi.stubGlobal('FileSystemFileHandle', FileHandle);
    vi.stubGlobal('FileSystemDirectoryHandle', DirectoryHandle);
    vi.stubGlobal('navigator', { storage: { getDirectory: () => Promise.resolve(disk) } });
    vi.stubGlobal('location', new URL('https://pos.test/'));
    // The library says at length which of its other storages this isn't a browser for.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('a window that can’t open them, because another holds them, never deletes them', async () => {
    const first = await openPool(await newWindow());
    const db = new first.OpfsSAHPoolDb('/erp-pos.sqlite3');
    db.exec("CREATE TABLE device (code TEXT); INSERT INTO device VALUES ('C01')");
    const files = fileCount(disk);
    expect(files).toBeGreaterThan(0);

    await expect(openPool(await newWindow(), 0)).rejects.toThrow('another access handle is open');
    expect(fileCount(disk)).toBe(files);

    // Both windows closed, and the counter opened again: still set up.
    db.close();
    first.pauseVfs();
    const again = await openPool(await newWindow());
    expect(new again.OpfsSAHPoolDb('/erp-pos.sqlite3').selectValue('SELECT code FROM device')).toBe('C01');
  });

  // W2-65: a counter that loads a new version opens its database while the page before still lets go of it.
  it('files that the page before lets go of a moment later are opened', async () => {
    const first = await openPool(await newWindow());
    const db = new first.OpfsSAHPoolDb('/erp-pos.sqlite3');
    db.exec("CREATE TABLE device (code TEXT); INSERT INTO device VALUES ('C01')");
    setTimeout(() => {
      db.close();
      first.pauseVfs();
    }, 700);

    const next = await openPool(await newWindow());
    expect(new next.OpfsSAHPoolDb('/erp-pos.sqlite3').selectValue('SELECT code FROM device')).toBe('C01');
  });

  it('files that stay held stop the counter after the wait, and none is deleted', async () => {
    const first = await openPool(await newWindow());
    new first.OpfsSAHPoolDb('/erp-pos.sqlite3').exec('CREATE TABLE device (code TEXT)');
    const files = fileCount(disk);
    const window = await newWindow();
    const started = Date.now();
    await expect(openPool(window, 600)).rejects.toThrow('another access handle is open');
    expect(Date.now() - started).toBeGreaterThanOrEqual(600);
    expect(fileCount(disk)).toBe(files);
  });
});
