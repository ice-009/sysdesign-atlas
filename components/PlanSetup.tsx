'use client';

import { useMemo, useState } from 'react';
import { IconCheck, IconChevron } from './Icons';
import type { PlanSection } from './useStudyPlan';
import { AMBER, DAYS, GREEN, fmtDay, fmtMin, ink, tint, PRIMARY } from './plan-ui';
import {
  type Done,
  type PlanTopic,
  type Settings,
  type StudyPlan,
  MAX_BUDGET,
  MIN_BUDGET,
  PRESETS,
  addDays,
  current,
  diffDays,
  newPlan,
  queueFor,
  schedule,
  withSettings,
} from '@/lib/study-plan';

const BUDGETS = [20, 30, 45, 60, 90, 120];
// Monday first.
const WEEK = [1, 2, 3, 4, 5, 6, 0];

/* Making the plan, or changing it: what to cover, how long a day, which days
   off, and an optional finish-by date. The summary underneath runs the real
   scheduler on every change, so the finish date it shows is the one you'll get. */
export default function PlanSetup({
  topics,
  sections,
  done,
  plan,
  pace,
  today,
  onSave,
  onCancel,
}: {
  topics: PlanTopic[];
  sections: PlanSection[];
  done: Done;
  plan: StudyPlan | null;
  pace: number;
  today: string;
  onSave: (plan: StudyPlan | null) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const v = plan ? current(plan) : null;
  const [chosen, setChosen] = useState<string[]>(v?.sections ?? []);
  const [minutes, setMinutes] = useState(v?.minutes ?? 45);
  const [custom, setCustom] = useState(v && !BUDGETS.includes(v.minutes) ? String(v.minutes) : '');
  const [off, setOff] = useState<number[]>(v?.off ?? []);
  const [target, setTarget] = useState(plan?.target ?? '');
  const [skip, setSkip] = useState<string[]>(plan?.skip ?? []);
  const [showTopics, setShowTopics] = useState(false);
  const [busy, setBusy] = useState(false);

  const allSlugs = sections.map((s) => s.slug);
  const ordered = allSlugs.filter((s) => chosen.includes(s));
  const presetOn = PRESETS.find((p) => {
    const want = p.sections.length ? p.sections : allSlugs;
    return want.length === ordered.length && want.every((s) => chosen.includes(s));
  })?.key;

  const settings: Settings = { sections: ordered, minutes, off, pace };
  const candidate: StudyPlan | null = useMemo(() => {
    if (!ordered.length) return null;
    const base = plan ? withSettings(plan, settings, today) : newPlan(settings, today);
    return { ...base, skip, target: target || null };
    // Keyed on the values: the arrays are new on every render.
  }, [plan, ordered.join(), minutes, off.join(), pace, today, skip.join(), target]);
  const preview = useMemo(() => (candidate ? schedule(candidate, topics, done, today) : null), [candidate, topics, done, today]);

  const bySection = useMemo(() => {
    const m = new Map<string, { total: number; left: number; minutes: number }>();
    for (const t of topics) {
      const r = m.get(t.sec) ?? { total: 0, left: 0, minutes: 0 };
      r.total++;
      if (!(t.slug in done) && !skip.includes(t.slug)) {
        r.left++;
        r.minutes += Math.round(t.minutes * pace);
      }
      m.set(t.sec, r);
    }
    return m;
  }, [topics, done, skip, pace]);

  const toggleSection = (slug: string) => setChosen((c) => (c.includes(slug) ? c.filter((s) => s !== slug) : [...c, slug]));
  const pickPreset = (key: string) => {
    const p = PRESETS.find((x) => x.key === key)!;
    setChosen(p.sections.length ? p.sections : allSlugs);
  };
  const setBudget = (m: number) => {
    setMinutes(Math.min(MAX_BUDGET, Math.max(MIN_BUDGET, Math.round(m))));
  };

  async function submit(p: StudyPlan | null) {
    setBusy(true);
    await onSave(p);
    setBusy(false);
  }

  const s = preview?.stats;
  const late = !!(preview?.finish && target && preview.finish > target);

  const label = (text: string, hint?: string) => (
    <div className="mb-3">
      <div className="text-[15px] font-bold" style={{ color: 'var(--text)' }}>
        {text}
      </div>
      {hint && (
        <p className="mt-0.5 text-[13px]" style={{ color: 'var(--text-dim)' }}>
          {hint}
        </p>
      )}
    </div>
  );
  const pill = (on: boolean) => ({
    borderColor: on ? 'var(--accent)' : 'var(--border)',
    background: on ? tint('var(--accent)', 12) : 'transparent',
    color: on ? 'var(--accent-text)' : 'var(--text-soft)',
  });

  return (
    <div className="grid gap-8">
      {/* 1 — what */}
      <section>
        {label('What are you preparing for?', 'Pick one, then add or remove sections. Topics you’ve already finished are left out.')}
        <div className="grid gap-2 sm:grid-cols-2">
          {PRESETS.map((p) => {
            const on = presetOn === p.key;
            return (
              <button
                key={p.key}
                type="button"
                onClick={() => pickPreset(p.key)}
                aria-pressed={on}
                className="rounded-xl border p-3.5 text-left transition-colors hover:bg-[var(--bg-inset)]"
                style={{ borderColor: on ? 'var(--accent)' : 'var(--border)', background: on ? tint('var(--accent)', 8) : 'var(--panel)' }}
              >
                <div className="text-[14px] font-bold" style={{ color: on ? 'var(--accent-text)' : 'var(--text)' }}>
                  {p.label}
                </div>
                <div className="mt-0.5 text-[12.5px]" style={{ color: 'var(--text-dim)' }}>
                  {p.blurb}
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {sections.map((sec) => {
            const on = chosen.includes(sec.slug);
            const r = bySection.get(sec.slug);
            return (
              <button
                key={sec.slug}
                type="button"
                onClick={() => toggleSection(sec.slug)}
                aria-pressed={on}
                className="inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[13px] font-semibold transition-colors"
                style={{
                  borderColor: on ? sec.accent : 'var(--border)',
                  background: on ? tint(sec.accent, 14) : 'transparent',
                  color: on ? ink(sec.accent) : 'var(--text-soft)',
                }}
              >
                {on && <IconCheck size={12} />}
                {sec.title}
                <span className="font-normal" style={{ color: 'var(--text-dim)' }}>
                  {r && r.left ? `${r.left} · ${fmtMin(r.minutes)}` : 'done'}
                </span>
              </button>
            );
          })}
        </div>

        {ordered.length > 0 && (
          <div className="mt-3">
            <button
              type="button"
              onClick={() => setShowTopics((x) => !x)}
              className="inline-flex items-center gap-1 text-[13px] font-semibold"
              style={{ color: 'var(--accent-text)' }}
            >
              {showTopics ? 'Hide topics' : skip.length ? `Choose topics (${skip.length} left out)` : 'Leave some topics out'}
              <span style={{ transform: showTopics ? 'rotate(90deg)' : undefined, display: 'inline-flex' }}>
                <IconChevron size={12} />
              </span>
            </button>
            {showTopics && (
              <div className="mt-3 grid max-h-[420px] gap-4 overflow-y-auto rounded-xl border p-4" style={{ borderColor: 'var(--border)' }}>
                {sections
                  .filter((sec) => chosen.includes(sec.slug))
                  .map((sec) => (
                    <div key={sec.slug}>
                      <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider" style={{ color: ink(sec.accent) }}>
                        {sec.title}
                      </div>
                      {queueFor(topics, [sec.slug], []).map((t) => {
                        const fin = t.slug in done;
                        const inPlan = !skip.includes(t.slug);
                        return (
                          <label key={t.slug} className="flex items-center gap-2.5 py-1 text-[13.5px]" style={{ color: fin ? 'var(--text-dim)' : 'var(--text)' }}>
                            <input
                              type="checkbox"
                              disabled={fin}
                              checked={fin || inPlan}
                              onChange={() => setSkip((k) => (inPlan ? [...k, t.slug] : k.filter((x) => x !== t.slug)))}
                            />
                            <span className={fin ? 'line-through' : ''}>{t.title}</span>
                            <span className="ml-auto shrink-0 text-[12px]" style={{ color: 'var(--text-dim)' }}>
                              {fin ? 'done' : fmtMin(Math.round(t.minutes * pace))}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 2 — how much */}
      <section>
        {label(
          'How much time a day?',
          pace !== 1
            ? `Times are scaled to your own reading pace: ${pace}× the estimates, from the topics you’ve timed.`
            : 'Study time, not clock time. Once you’ve timed a few topics the plan adjusts to your pace.'
        )}
        <div className="flex flex-wrap items-center gap-2">
          {BUDGETS.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setBudget(m);
                setCustom('');
              }}
              aria-pressed={minutes === m && !custom}
              className="rounded-full border px-3.5 py-1.5 text-[13.5px] font-semibold transition-colors"
              style={pill(minutes === m && !custom)}
            >
              {fmtMin(m)}
            </button>
          ))}
          <label className="inline-flex items-center gap-2 text-[13px]" style={{ color: 'var(--text-dim)' }}>
            or
            <input
              type="number"
              inputMode="numeric"
              min={MIN_BUDGET}
              max={MAX_BUDGET}
              value={custom}
              placeholder="min"
              onChange={(e) => {
                setCustom(e.target.value);
                const n = Number(e.target.value);
                if (n >= MIN_BUDGET && n <= MAX_BUDGET) setBudget(n);
              }}
              className="w-20 rounded-lg border px-2.5 py-1.5 text-[13.5px]"
              style={{ borderColor: custom ? 'var(--accent)' : 'var(--border)', background: 'var(--panel)', color: 'var(--text)' }}
            />
          </label>
        </div>
      </section>

      {/* 3 — when */}
      <section className="grid gap-8 sm:grid-cols-2">
        <div>
          {label('Days off', 'Nothing is planned on these days.')}
          <div className="flex flex-wrap gap-1.5">
            {WEEK.map((d) => {
              const on = off.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  disabled={!on && off.length >= 6}
                  onClick={() => setOff((o) => (on ? o.filter((x) => x !== d) : [...o, d]))}
                  className="w-12 rounded-lg border py-1.5 text-[13px] font-semibold transition-colors disabled:opacity-40"
                  style={pill(on)}
                >
                  {DAYS[d]}
                </button>
              );
            })}
          </div>
        </div>
        <div>
          {label('Finish by', 'Optional. The plan tells you if your pace gets you there.')}
          <div className="flex items-center gap-2">
            <input
              type="date"
              min={addDays(today, 1)}
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              className="rounded-lg border px-3 py-1.5 text-[13.5px]"
              style={{ borderColor: 'var(--border)', background: 'var(--panel)', color: 'var(--text)' }}
            />
            {target && (
              <button type="button" onClick={() => setTarget('')} className="text-[13px] font-semibold" style={{ color: 'var(--text-dim)' }}>
                Clear
              </button>
            )}
          </div>
        </div>
      </section>

      {/* what that adds up to */}
      <section
        className="rounded-2xl border p-5"
        style={{ borderColor: late ? tint(AMBER, 50) : 'var(--border)', background: late ? tint(AMBER, 8) : 'var(--bg-inset)' }}
      >
        {!candidate || !s ? (
          <p className="text-[14px]" style={{ color: 'var(--text-dim)' }}>
            Pick at least one section to see your plan.
          </p>
        ) : !s.remaining ? (
          <p className="text-[14px] font-semibold" style={{ color: GREEN }}>
            You’ve finished every topic in these sections. Add another section to keep going.
          </p>
        ) : (
          <>
            <div className="text-[15px] font-bold" style={{ color: 'var(--text)' }}>
              {s.remaining} topics · about {fmtMin(s.remainingMinutes)} of study
            </div>
            <p className="mt-1 text-[13.5px] leading-relaxed" style={{ color: 'var(--text-soft)' }}>
              At {fmtMin(minutes)} a day{off.length ? `, ${7 - off.length} days a week` : ''}, you finish on{' '}
              <b style={{ color: 'var(--text)' }}>{preview!.finish ? fmtDay(preview!.finish) : '—'}</b>
              {preview!.finish && ` (${Math.max(1, Math.round(diffDays(today, preview!.finish) / 7))} weeks)`}.
              {target && preview!.finish && !late && ` That’s ${diffDays(preview!.finish, target)} days before your target.`}
            </p>
            {late && (
              <p className="mt-2 text-[13.5px] font-semibold" style={{ color: AMBER }}>
                That’s after {fmtDay(target)}.{' '}
                {s.needed && s.needed <= MAX_BUDGET ? (
                  <>
                    About {fmtMin(s.needed)} a day gets you there.{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setBudget(s.needed!);
                        setCustom(BUDGETS.includes(s.needed!) ? '' : String(s.needed));
                      }}
                      className="underline underline-offset-2"
                    >
                      Use {fmtMin(s.needed)} a day
                    </button>
                  </>
                ) : (
                  'It would take more than 8 hours a day — pick a later date or fewer sections.'
                )}
              </p>
            )}
            {preview!.todayPlan.entries.length > 0 && (
              <p className="mt-2 text-[13px]" style={{ color: 'var(--text-dim)' }}>
                Today: {preview!.todayPlan.entries.map((e) => e.topic.title).join(' · ')}
              </p>
            )}
          </>
        )}
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={!candidate || busy}
          onClick={() => candidate && submit(candidate)}
          className="rounded-xl px-5 py-2.5 text-[14.5px] font-bold transition-opacity disabled:opacity-40"
          style={PRIMARY}
        >
          {plan ? 'Save changes' : 'Start my plan'}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="rounded-xl border px-4 py-2.5 text-[14px] font-semibold" style={{ borderColor: 'var(--border)', color: 'var(--text-soft)' }}>
            Cancel
          </button>
        )}
        {plan && (
          <div className="ml-auto flex gap-4 text-[13px] font-semibold">
            <button
              type="button"
              disabled={!candidate || busy}
              onClick={() => {
                if (candidate && confirm('Start over from today? Your plan’s history (the calendar) is cleared; finished topics stay finished.'))
                  submit(newPlan(settings, today, target || null, skip));
              }}
              style={{ color: 'var(--text-dim)' }}
            >
              Start over from today
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => confirm('Delete your plan? Finished topics stay finished.') && submit(null)}
              style={{ color: 'var(--text-dim)' }}
            >
              Delete plan
            </button>
          </div>
        )}
      </div>
      <p className="-mt-4 text-[12.5px]" style={{ color: 'var(--text-dim)' }}>
        {plan
          ? 'Changes apply from today. Days already behind you keep the plan they had.'
          : 'Anything you don’t finish moves to the top of the next day’s list, and the rest of the plan shifts back to make room.'}
      </p>
    </div>
  );
}
