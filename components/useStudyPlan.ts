'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useProgress } from './ProgressProvider';
import { type Done, type PlanTopic, type StudyPlan, dayKey, schedule } from '@/lib/study-plan';

export type PlanSection = { slug: string; title: string; accent: string };

export type PlanPayload = {
  plan: StudyPlan | null;
  done: Done;
  started: Record<string, number>;
  pace: number;
  topics?: PlanTopic[];
  sections?: PlanSection[];
};

/* One fetch shared by every mount for a short while, so stepping through
   topic pages doesn't ask the server for the plan on every page. */
let shared: { at: number; data: Promise<PlanPayload | null> } | null = null;
function fetchShared(force = false) {
  if (!force && shared && Date.now() - shared.at < 30_000) return shared.data;
  const data = fetch('/api/plan?topics=1')
    .then((r) => (r.ok ? (r.json() as Promise<PlanPayload>) : null))
    .catch(() => null);
  shared = { at: Date.now(), data };
  return data;
}

// When a topic was first seen finished in this tab, so its day stays put.
const seenDone = new Map<string, number>();

/* The reader's study plan and today's schedule, kept live: ticks made
   anywhere on the website show at once (through ProgressProvider), and the
   plan and finish times are fetched again when the tab comes back. */
export function useStudyPlan(initial?: PlanPayload) {
  const { status } = useSession();
  const { progress, ready, setCompleted } = useProgress();
  const [data, setData] = useState<PlanPayload | null>(initial ?? null);
  const [today, setToday] = useState<string | null>(null);
  const [error, setError] = useState('');
  const lastSave = useRef(0);

  // Today is the reader's own calendar day, so it's only known in the browser.
  useEffect(() => {
    setToday(dayKey());
    const id = setInterval(() => setToday(dayKey()), 60_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (status !== 'authenticated') return;
    let alive = true;
    let last = Date.now();
    if (!initial) fetchShared().then((d) => alive && d && setData(d));
    const refresh = async () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 10_000) return;
      if (Date.now() - lastSave.current < 5_000) return;
      last = Date.now();
      const d = await fetchShared(true);
      if (alive && d && Date.now() - lastSave.current >= 5_000) setData((prev) => ({ ...d, topics: d.topics ?? prev?.topics, sections: d.sections ?? prev?.sections }));
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const id = setInterval(refresh, 90_000);
    return () => {
      alive = false;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      clearInterval(id);
    };
  }, [status, initial]);

  // The server's finish times, overridden by what this tab knows right now.
  const done = useMemo(() => {
    if (!data) return null;
    const out: Done = { ...data.done };
    if (ready) {
      for (const [slug, row] of Object.entries(progress)) {
        if (row.completed && !(slug in out)) {
          if (!seenDone.has(slug)) seenDone.set(slug, Date.now());
          out[slug] = seenDone.get(slug)!;
        } else if (!row.completed && slug in out) {
          delete out[slug];
          seenDone.delete(slug);
        }
      }
    }
    return out;
  }, [data, progress, ready]);

  const started = useMemo(() => {
    const out: Record<string, number> = { ...(data?.started ?? {}) };
    if (ready) for (const [slug, row] of Object.entries(progress)) if (!row.completed && row.timeSpent > 0) out[slug] = row.timeSpent;
    return out;
  }, [data, progress, ready]);

  const sched = useMemo(
    () => (data?.plan && data.topics && done && today ? schedule(data.plan, data.topics, done, today) : null),
    [data, done, today]
  );

  const save = useCallback(async (plan: StudyPlan | null) => {
    lastSave.current = Date.now();
    let before: StudyPlan | null = null;
    setData((d) => {
      before = d?.plan ?? null;
      return d ? { ...d, plan } : d;
    });
    setError('');
    try {
      const res = await fetch('/api/plan', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ plan }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const out = (await res.json()) as { plan: StudyPlan | null };
      setData((d) => (d ? { ...d, plan: out.plan } : d));
      shared = null;
      return true;
    } catch {
      setData((d) => (d ? { ...d, plan: before } : d));
      setError('Couldn’t save your plan — check your connection and try again.');
      return false;
    }
  }, []);

  const markDone = useCallback((t: PlanTopic, value: boolean) => setCompleted(t.slug, t.sec, value), [setCompleted]);

  return { data, today, sched, done, started, save, markDone, error, signedIn: status === 'authenticated' };
}
