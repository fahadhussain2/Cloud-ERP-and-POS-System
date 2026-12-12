import { useCallback, useEffect, useRef, useState } from 'react';

import type { Api } from '../api';

// Loading (W2-44 plan, D-153): one hook for every load in the back office, so no screen handles timers or late answers
// itself. Nothing grey for the first 250 ms (a quick answer just appears); once shown, the grey stays at least 300 ms
// (it never blinks); loading again keeps the last answer, marked stale; only the newest request counts; a failure, a
// dropped connection included, ends in a failure the screen can retry, never in endless loading.

/** How long a load waits before anything grey shows. */
export const LOAD_WAIT_MS = 250;
/** How long the grey stays once shown; an answer that comes sooner is held until then. */
export const LOAD_MIN_MS = 300;

/** A load that failed: the answer's status (0: no answer, the connection dropped) and its `error` words, if any. */
export interface LoadFailure {
  status: number;
  error: string | null;
}

export interface Load<T> {
  /** The last good answer: kept while the next one loads, null before the first and after a failure. */
  data: T | null;
  failure: LoadFailure | null;
  /** A request is out. */
  loading: boolean;
  /** Its grey (a first load) or dimming (loading again) shows: from 250 ms, for at least 300 ms. */
  shown: boolean;
  /** `data` is an earlier answer, and a newer one is out. */
  stale: boolean;
  /** Asks again for the same address. */
  retry: () => void;
}

interface Settled<T> {
  /** The request the data or failure answers. */
  key: string | null;
  data: T | null;
  failure: LoadFailure | null;
  shown: boolean;
}

const errorOf = (body: unknown): string | null => {
  const error = (body as { error?: unknown } | null)?.error;
  return typeof error === 'string' ? error : null;
};

/**
 * Loads `url` with GET, again whenever it or `version` changes (after a change on the screen), or on `retry`. A null
 * address loads nothing.
 */
export function useLoad<T>(api: Api, url: string | null, version = 0): Load<T> {
  const [attempt, setAttempt] = useState(0);
  const key = url === null ? null : `${version}|${attempt}|${url}`;
  const [state, setState] = useState<Settled<T>>({ key: null, data: null, failure: null, shown: false });
  // When the grey began to show; null while it doesn't. Outlives one request, so a change while it shows keeps it on.
  const shownAt = useRef<number | null>(null);
  // No address any more: the last answer goes, so a later address doesn't show it as its own old rows.
  const [had, setHad] = useState(key !== null);
  if ((key !== null) !== had) {
    setHad(key !== null);
    if (key === null) setState({ key: null, data: null, failure: null, shown: false });
  }

  useEffect(() => {
    if (url === null || key === null) {
      shownAt.current = null;
      return;
    }
    let live = true;
    const timers: ReturnType<typeof setTimeout>[] = [];
    if (shownAt.current === null)
      timers.push(
        setTimeout(() => {
          shownAt.current = Date.now();
          setState((s) => ({ ...s, shown: true }));
        }, LOAD_WAIT_MS),
      );
    const settle = (answer: { data: T | null; failure: LoadFailure | null }) => {
      if (!live) return;
      const apply = () => {
        shownAt.current = null;
        setState({ key, ...answer, shown: false });
      };
      const since = shownAt.current === null ? null : Date.now() - shownAt.current;
      if (since !== null && since < LOAD_MIN_MS) timers.push(setTimeout(apply, LOAD_MIN_MS - since));
      else apply();
    };
    api('GET', url).then(
      (r) =>
        settle(
          r.status === 200
            ? { data: r.body as T, failure: null }
            : { data: null, failure: { status: r.status, error: errorOf(r.body) } },
        ),
      // No answer at all: the connection dropped, or the server could not be reached.
      () => settle({ data: null, failure: { status: 0, error: null } }),
    );
    return () => {
      live = false;
      for (const t of timers) clearTimeout(t);
    };
  }, [api, url, key]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  if (key === null) return { data: null, failure: null, loading: false, shown: false, stale: false, retry };
  const loading = state.key !== key;
  return {
    data: state.data,
    failure: loading ? null : state.failure,
    loading,
    shown: loading && state.shown,
    stale: loading && state.data !== null,
    retry,
  };
}

/** What a screen's loads come to together (W2-44 part C, D-153): its lookups and its list, say. */
export interface LoadState {
  /** One of them has no answer yet. */
  waiting: boolean;
  /** Waiting with nothing failed, and the grey shows: from 250 ms, for at least 300 ms. */
  grey: boolean;
  /** All are in and one loads again: the last answers stay, dimmed under the bar. */
  updating: boolean;
  /** The first failure (a 404: not found), if any. */
  failure: LoadFailure | null;
  /** Asks again for each that failed. */
  retry: () => void;
}

/** A record's load that found nothing: no such record (404), or an address that can't name one (400). */
export const isMissing = (failure: LoadFailure | null): boolean =>
  failure !== null && (failure.status === 404 || failure.status === 400);

/** The loads of one screen as one state; pass only loads that have an address. */
export function loadState(...loads: Load<unknown>[]): LoadState {
  const failed = loads.filter((l) => l.failure !== null);
  const waiting = loads.some((l) => l.data === null);
  const shown = loads.some((l) => l.shown);
  return {
    waiting,
    grey: waiting && shown && failed.length === 0,
    updating: !waiting && shown,
    failure: failed[0]?.failure ?? null,
    retry: () => {
      for (const l of failed) l.retry();
    },
  };
}

/** A flag that turns on only once it has held 250 ms, and off at once: for a wait that isn't a `useLoad`. */
export function useShown(flag: boolean): boolean {
  const [held, setHeld] = useState(false);
  const [was, setWas] = useState(flag);
  if (flag !== was) {
    setWas(flag);
    if (!flag) setHeld(false);
  }
  useEffect(() => {
    if (!flag) return;
    const timer = setTimeout(() => setHeld(true), LOAD_WAIT_MS);
    return () => clearTimeout(timer);
  }, [flag]);
  return flag && held;
}

/**
 * Grey for a wait that isn't a `useLoad` and whose screen can wait for it (opening the back office): on once `flag`
 * has held 250 ms, and then on for at least 300 ms, also after `flag` drops; the caller draws the grey, or nothing,
 * until it is off.
 */
export function useHeld(flag: boolean): boolean {
  const [on, setOn] = useState(false);
  // The grey has shown its 300 ms: it goes as soon as the wait is over.
  const [done, setDone] = useState(false);
  const [was, setWas] = useState(flag);
  // When the grey began: the 300 ms count from there, not from when the screen next draws.
  const since = useRef(0);
  if (flag !== was) {
    setWas(flag);
    if (flag) {
      setOn(false);
      setDone(false);
    }
  }
  useEffect(() => {
    if (!flag || on) return;
    const timer = setTimeout(() => {
      since.current = Date.now();
      setOn(true);
    }, LOAD_WAIT_MS);
    return () => clearTimeout(timer);
  }, [flag, on]);
  useEffect(() => {
    if (!on || done) return;
    const timer = setTimeout(() => setDone(true), Math.max(0, LOAD_MIN_MS - (Date.now() - since.current)));
    return () => clearTimeout(timer);
  }, [on, done]);
  return on && (flag || !done);
}
