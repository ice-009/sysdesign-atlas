'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';

export type ProgressRow = { completed: boolean; confidence: number; timeSpent: number };
type Map_ = Record<string, ProgressRow>;

/** Logged time vs. reading estimate, across every topic you have timed. */
export type Pace = {
  topics: number;
  seconds: number;
  estimateSeconds: number;
  ratio: number | null;
};

type Ctx = {
  progress: Map_;
  bookmarks: Set<string>;
  pace: Pace | null;
  total: number;
  done: number;
  ready: boolean;
  setCompleted: (slug: string, section: string, completed: boolean) => void;
  setConfidence: (slug: string, section: string, confidence: number) => void;
  addTime: (slug: string, section: string, seconds: number) => void;
  toggleBookmark: (slug: string, section: string, title: string) => void;
};

const ProgressCtx = createContext<Ctx | null>(null);

const LS_KEY = 'sd.progress.guest';

const EMPTY_ROW: ProgressRow = { completed: false, confidence: 0, timeSpent: 0 };

export function ProgressProvider({
  total,
  children,
}: {
  total: number;
  children: React.ReactNode;
}) {
  const { status } = useSession();
  const signedIn = status === 'authenticated';

  const [progress, setProgress] = useState<Map_>({});
  const [bookmarks, setBookmarks] = useState<Set<string>>(new Set());
  const [pace, setPace] = useState<Pace | null>(null);
  const [ready, setReady] = useState(false);

  // When this tab last wrote something; a refresh landing right after a write
  // could carry the server's pre-write copy and undo the optimistic update.
  const lastWrite = useRef(0);

  const fetchServer = useCallback(async () => {
    const [p, b] = await Promise.all([
      fetch('/api/progress').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('/api/bookmarks').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    return { p, b };
  }, []);

  // Signed in → server is the source of truth. Signed out → localStorage,
  // so the app still works before someone creates an account.
  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (signedIn) {
        const { p, b } = await fetchServer();
        if (cancelled) return;
        setProgress(p?.progress ?? {});
        setPace(p?.pace ?? null);
        setBookmarks(new Set(b?.bookmarks ?? []));
      } else if (status === 'unauthenticated') {
        try {
          const saved: Record<string, Partial<ProgressRow>> = JSON.parse(
            localStorage.getItem(LS_KEY) ?? '{}'
          );
          const rows: Map_ = {};
          // Rows written before the topic timer existed have no timeSpent.
          for (const [slug, r] of Object.entries(saved)) rows[slug] = { ...EMPTY_ROW, ...r };
          setProgress(rows);
        } catch {
          setProgress({});
        }
      }
      if (!cancelled && status !== 'loading') setReady(true);
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [signedIn, status, fetchServer]);

  /* Marks made in the Mac or iPad app reach the server through their sync,
     so pick them up when you come back to this tab, and now and then while
     it's open. A failed fetch leaves what's on screen alone. */
  useEffect(() => {
    if (!signedIn) return;
    let last = Date.now();
    let busy = false;
    const refresh = async () => {
      if (busy || document.visibilityState !== 'visible') return;
      if (Date.now() - last < 10_000 || Date.now() - lastWrite.current < 5_000) return;
      busy = true;
      last = Date.now();
      try {
        const { p, b } = await fetchServer();
        if (Date.now() - lastWrite.current < 5_000) return;
        if (p?.progress) setProgress(p.progress);
        if (p && 'pace' in p) setPace(p.pace ?? null);
        if (b?.bookmarks) setBookmarks(new Set(b.bookmarks));
      } finally {
        busy = false;
      }
    };
    const onVis = () => document.visibilityState === 'visible' && refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVis);
    const id = window.setInterval(refresh, 90_000);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVis);
      window.clearInterval(id);
    };
  }, [signedIn, fetchServer]);

  const persistGuest = useCallback((next: Map_) => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(next));
    } catch {}
  }, []);

  const push = useCallback(
    (slug: string, section: string, patch: Partial<ProgressRow>) => {
      setProgress((prev) => {
        const base: ProgressRow = prev[slug] ?? EMPTY_ROW;
        const next = { ...prev, [slug]: { ...base, ...patch } };
        if (!signedIn) persistGuest(next);
        return next;
      });
      if (signedIn) {
        lastWrite.current = Date.now();
        // Optimistic — the UI already moved. A failure just means it retries next visit.
        fetch('/api/progress', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ slug, section, ...patch }),
        }).catch(() => {});
      }
    },
    [signedIn, persistGuest]
  );

  /* Time is the one field the client can't just overwrite: two tabs on the same
     topic would clobber each other. The client sends a delta and the server
     increments, so it stays additive either way. */
  const addTime = useCallback(
    (slug: string, section: string, seconds: number) => {
      if (seconds <= 0) return;
      setProgress((prev) => {
        const base: ProgressRow = prev[slug] ?? EMPTY_ROW;
        const next = { ...prev, [slug]: { ...base, timeSpent: base.timeSpent + seconds } };
        if (!signedIn) persistGuest(next);
        return next;
      });
      if (signedIn) {
        lastWrite.current = Date.now();
        fetch('/api/progress', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ slug, section, seconds }),
        })
          .then((r) => r.json())
          .then((d) => {
            if (d?.pace) setPace(d.pace);
          })
          .catch(() => {});
      }
    },
    [signedIn, persistGuest]
  );

  const value = useMemo<Ctx>(
    () => ({
      progress,
      bookmarks,
      pace,
      total,
      done: Object.values(progress).filter((p) => p.completed).length,
      ready,
      setCompleted: (slug, section, completed) => push(slug, section, { completed }),
      setConfidence: (slug, section, confidence) => push(slug, section, { confidence }),
      addTime,
      toggleBookmark: (slug, section, title) => {
        setBookmarks((prev) => {
          const next = new Set(prev);
          next.has(slug) ? next.delete(slug) : next.add(slug);
          return next;
        });
        if (signedIn) {
          lastWrite.current = Date.now();
          fetch('/api/bookmarks', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ slug, section, title }),
          }).catch(() => {});
        }
      },
    }),
    [progress, bookmarks, pace, total, ready, push, addTime, signedIn]
  );

  return <ProgressCtx.Provider value={value}>{children}</ProgressCtx.Provider>;
}

export function useProgress() {
  const ctx = useContext(ProgressCtx);
  if (!ctx) throw new Error('useProgress must be used inside <ProgressProvider>');
  return ctx;
}
