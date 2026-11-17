'use client';

import { useState } from 'react';
import Link from 'next/link';
import { IconArrow, IconCheck } from './Icons';
import PlanSetup from './PlanSetup';
import PlanCalendar from './PlanCalendar';
import { type PlanPayload, type PlanSection, useStudyPlan } from './useStudyPlan';
import { AMBER, Chip, GREEN, carriedLabel, fmtDay, fmtMin, ink, relDay, sectionOf, tint, topicHref, PRIMARY } from './plan-ui';
import { type Entry, type Schedule, MAX_BUDGET, current, withSettings } from '@/lib/study-plan';

type Tab = 'today' | 'calendar' | 'edit';

/* /plan: the reader's own plan. Today first and on its own — one thing to do
   now, the rest of today under it, nothing else competing — with the calendar
   and the settings a tab away. */
export default function StudyPlanView({ initial, view }: { initial: PlanPayload; view?: string }) {
  const p = useStudyPlan(initial);
  const [tab, setTab] = useState<Tab>(view === 'calendar' || view === 'edit' ? view : 'today');
  const plan = p.data?.plan ?? null;
  const topics = p.data?.topics ?? [];
  const sections = p.data?.sections ?? [];

  if (!p.today || !p.data || !p.done) {
    return <div className="h-[420px] rounded-2xl border" style={{ borderColor: 'var(--border)', background: 'var(--panel)' }} />;
  }

  if (!plan || tab === 'edit') {
    return (
      <div>
        <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-dim)' }}>
          {plan ? 'Your plan' : 'Make your plan'}
        </div>
        <h1 className="mt-1 text-[clamp(1.7rem,3.2vw,2.2rem)] font-extrabold tracking-[-0.03em]" style={{ color: 'var(--text)' }}>
          {plan ? 'Change your plan' : 'A plan that fits your days'}
        </h1>
        {!plan && (
          <p className="mt-2 max-w-[62ch] text-[15.5px]" style={{ color: 'var(--text-soft)' }}>
            Tell Atlas what you’re preparing for and how much time you have. Each day you get a short list for that day only, and anything you don’t
            finish moves to the next day.
          </p>
        )}
        <div className="mt-8">
          <PlanSetup
            topics={topics}
            sections={sections}
            done={p.done}
            plan={plan}
            pace={p.data.pace}
            today={p.today}
            onSave={async (next) => {
              const ok = await p.save(next);
              if (ok) setTab('today');
              return ok;
            }}
            onCancel={plan ? () => setTab('today') : undefined}
          />
        </div>
        {p.error && (
          <p className="mt-4 text-[13px]" style={{ color: '#e11d48' }}>
            {p.error}
          </p>
        )}
      </div>
    );
  }

  const s = p.sched;
  if (!s) return null;
  const entries = s.todayPlan.entries;
  const open = entries.filter((e) => !e.doneOn);
  const finished = entries.filter((e) => e.doneOn);
  const leftMin = open.reduce((a, e) => a + e.cost, 0);

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-dim)' }}>
            Today · {fmtDay(s.today)}
          </div>
          <h1 className="mt-1 text-[clamp(1.7rem,3.2vw,2.2rem)] font-extrabold tracking-[-0.03em]" style={{ color: 'var(--text)' }}>
            {headline(s, open.length, leftMin)}
          </h1>
        </div>
        <nav className="flex rounded-xl border p-1" style={{ borderColor: 'var(--border)', background: 'var(--panel)' }} aria-label="Plan views">
          {(
            [
              ['today', 'Today'],
              ['calendar', 'Calendar'],
              ['edit', 'Edit plan'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              aria-current={tab === k ? 'page' : undefined}
              className="rounded-lg px-3.5 py-1.5 text-[13.5px] font-semibold transition-colors"
              style={{ background: tab === k ? 'var(--bg-inset)' : 'transparent', color: tab === k ? 'var(--text)' : 'var(--text-dim)' }}
            >
              {label}
            </button>
          ))}
        </nav>
      </div>

      {tab === 'calendar' ? (
        <div className="mt-8">
          <PlanCalendar sched={s} plan={plan} sections={sections} />
        </div>
      ) : (
        <Today p={p} s={s} open={open} finished={finished} sections={sections} />
      )}
    </div>
  );
}

function headline(s: Schedule, open: number, leftMin: number) {
  if (!s.stats.remaining && !s.todayPlan.entries.some((e) => !e.doneOn)) return 'Your plan is complete';
  if (s.todayPlan.status === 'today' && !s.todayPlan.entries.length) return s.todayPlan.extra.length ? 'Day off — and you read anyway' : 'Day off';
  if (!open) return 'Done for today';
  return `${open} to go · about ${fmtMin(leftMin)}`;
}

function Today({
  p,
  s,
  open,
  finished,
  sections,
}: {
  p: ReturnType<typeof useStudyPlan>;
  s: Schedule;
  open: Entry[];
  finished: Entry[];
  sections: PlanSection[];
}) {
  const plan = p.data!.plan!;
  const v = current(plan);
  const entries = s.todayPlan.entries;
  const now = open[0];
  const rest = open.slice(1);
  const tomorrow = s.future[0];
  const total = entries.length;
  const pct = total ? Math.round((finished.length / total) * 100) : 0;
  const carried = open.filter((e) => e.carried).length;

  const tick = (e: Entry) => p.markDone(e.topic, !e.doneOn);

  const meta = (e: Entry) => {
    const sec = sectionOf(sections, e.topic.sec);
    const read = p.started[e.topic.slug];
    const part = read && !e.doneOn ? Math.min(0.9, read / 60 / e.cost) : 0;
    return (
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px]" style={{ color: 'var(--text-dim)' }}>
        <span className="font-semibold" style={{ color: ink(sec.accent) }}>
          {sec.title}
        </span>
        <span>· {part >= 0.1 ? `about ${fmtMin(Math.max(1, Math.round(e.cost * (1 - part))))} left` : fmtMin(e.cost)}</span>
        {e.carried && !e.doneOn && <Chip color={AMBER}>{carriedLabel(e.since, s.today)}</Chip>}
        {part >= 0.1 && <Chip color="#38bdf8">{Math.round(part * 100)}% read</Chip>}
      </div>
    );
  };

  const row = (e: Entry) => {
    const fin = !!e.doneOn;
    return (
      <li key={e.topic.slug} className="flex items-center gap-3 py-3" style={{ borderTop: '1px solid var(--border)' }}>
        <button
          type="button"
          onClick={() => tick(e)}
          aria-pressed={fin}
          aria-label={fin ? `Mark ${e.topic.title} not done` : `Mark ${e.topic.title} done`}
          className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full border-2 transition-colors"
          style={{ borderColor: fin ? GREEN : 'var(--border-strong)', background: fin ? GREEN : 'transparent', color: fin ? '#fff' : 'transparent' }}
        >
          <IconCheck size={13} />
        </button>
        <Link href={topicHref(e.topic)} className="min-w-0 flex-1 group">
          <div
            className="text-[15px] font-semibold leading-snug group-hover:underline"
            style={{ color: fin ? 'var(--text-dim)' : 'var(--text)', textDecoration: fin ? 'line-through' : undefined }}
          >
            {e.topic.title}
          </div>
          {meta(e)}
        </Link>
      </li>
    );
  };

  return (
    <div className="mt-6">
      {total > 0 && (
        <div className="h-1.5 overflow-hidden rounded-full" style={{ background: 'var(--bg-inset)' }} aria-label={`${pct}% of today done`}>
          <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${pct}%`, background: GREEN }} />
        </div>
      )}
      {carried > 0 && (
        <p className="mt-3 text-[13.5px]" style={{ color: AMBER }}>
          {carried === 1 ? '1 topic' : `${carried} topics`} from an earlier day {carried === 1 ? 'is' : 'are'} first. The rest of your plan has moved back to make room.
        </p>
      )}

      {now ? (
        <section
          className="mt-6 rounded-2xl border p-6"
          style={{ borderColor: tint('var(--accent)', 45), background: `linear-gradient(180deg, ${tint('var(--accent)', 7)}, var(--panel))` }}
        >
          <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--accent-text)' }}>
            Now
          </div>
          <h2 className="mt-1.5 text-[22px] font-extrabold leading-tight tracking-[-0.02em]" style={{ color: 'var(--text)' }}>
            {now.topic.title}
          </h2>
          {meta(now)}
          <div className="mt-5 flex flex-wrap gap-2.5">
            <Link
              href={topicHref(now.topic)}
              className="inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-[14.5px] font-bold"
              style={PRIMARY}
            >
              {p.started[now.topic.slug] ? 'Continue reading' : 'Start reading'} <IconArrow size={15} />
            </Link>
            <button
              type="button"
              onClick={() => tick(now)}
              className="rounded-xl border px-4 py-2.5 text-[14px] font-semibold transition-colors hover:bg-[var(--bg-inset)]"
              style={{ borderColor: 'var(--border)', color: 'var(--text-soft)' }}
            >
              Mark done
            </button>
          </div>
        </section>
      ) : (
        <DoneState s={s} sections={sections} />
      )}

      {rest.length > 0 && (
        <section className="mt-8">
          <div className="mb-1 text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-dim)' }}>
            Then
          </div>
          <ul>{rest.map(row)}</ul>
        </section>
      )}

      {(finished.length > 0 || s.todayPlan.extra.length > 0) && (
        <section className="mt-8">
          <div className="mb-1 text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-dim)' }}>
            Done today
          </div>
          <ul>
            {finished.map(row)}
            {s.todayPlan.extra.map((e) => (
              <li key={e.topic.slug} className="flex items-center gap-3 py-2.5 text-[14px]" style={{ borderTop: '1px solid var(--border)', color: 'var(--text-dim)' }}>
                <span className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full" style={{ background: tint(GREEN, 18), color: GREEN }}>
                  <IconCheck size={13} />
                </span>
                <span className="flex-1">{e.topic.title}</span>
                <Chip color={GREEN}>read ahead</Chip>
              </li>
            ))}
          </ul>
        </section>
      )}

      {now && tomorrow && (
        <p className="mt-8 text-[13px]" style={{ color: 'var(--text-dim)' }}>
          Not finished today? It goes to the top of {relDay(tomorrow.date, s.today) === 'tomorrow' ? 'tomorrow' : fmtDay(tomorrow.date)}’s list.
        </p>
      )}

      <Pace p={p} s={s} plan={plan} minutes={v.minutes} />
    </div>
  );
}

function DoneState({ s, sections }: { s: Schedule; sections: PlanSection[] }) {
  const next = s.future[0];
  if (!s.stats.remaining && !next) {
    return (
      <section className="mt-6 rounded-2xl border p-6" style={{ borderColor: tint(GREEN, 40), background: tint(GREEN, 8) }}>
        <h2 className="text-[19px] font-bold" style={{ color: 'var(--text)' }}>
          Every topic in your plan is finished.
        </h2>
        <p className="mt-1 text-[14px]" style={{ color: 'var(--text-soft)' }}>
          Add a section under Edit plan to keep going, or turn what you’ve read into recall on the Drills page.
        </p>
      </section>
    );
  }
  const off = s.todayPlan.entries.length === 0;
  return (
    <section className="mt-6 rounded-2xl border p-6" style={{ borderColor: off ? 'var(--border)' : tint(GREEN, 40), background: off ? 'var(--panel)' : tint(GREEN, 8) }}>
      <h2 className="text-[19px] font-bold" style={{ color: 'var(--text)' }}>
        {off ? 'Nothing planned today. Rest is part of the plan.' : 'That’s today’s plan done. Stop here, or read ahead.'}
      </h2>
      {next && (
        <>
          <p className="mt-1 text-[14px]" style={{ color: 'var(--text-soft)' }}>
            {relDay(next.date, s.today) === 'tomorrow' ? 'Tomorrow' : fmtDay(next.date)}: {next.entries.length} {next.entries.length === 1 ? 'topic' : 'topics'} ·{' '}
            {fmtMin(next.minutes)}
          </p>
          <ul className="mt-3 grid gap-1.5">
            {next.entries.map((e) => (
              <li key={e.topic.slug} className="flex items-center gap-2 text-[14px]">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: sectionOf(sections, e.topic.sec).accent }} />
                <Link href={topicHref(e.topic)} className="hover:underline" style={{ color: 'var(--text)' }}>
                  {e.topic.title}
                </Link>
                <span style={{ color: 'var(--text-dim)' }}>· {fmtMin(e.cost)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[12.5px]" style={{ color: 'var(--text-dim)' }}>
            Reading ahead is fine — whatever you finish today comes off the next days’ lists.
          </p>
        </>
      )}
    </section>
  );
}

/* One line on where the whole plan stands, and the one-click fix when the
   target date is out of reach. */
function Pace({ p, s, plan, minutes }: { p: ReturnType<typeof useStudyPlan>; s: Schedule; plan: NonNullable<PlanPayload['plan']>; minutes: number }) {
  const st = s.stats;
  const late = !!(plan.target && s.finish && s.finish > plan.target);
  const canFix = late && st.needed && st.needed > minutes && st.needed <= MAX_BUDGET;
  return (
    <div className="mt-10 flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-5 text-[13px]" style={{ borderColor: 'var(--border)', color: 'var(--text-dim)' }}>
      <span>
        <b style={{ color: 'var(--text)' }}>
          {st.done} of {st.total}
        </b>{' '}
        topics
      </span>
      {s.finish && (
        <span>
          finishing <b style={{ color: late ? AMBER : 'var(--text)' }}>{fmtDay(s.finish)}</b>
          {plan.target && (late ? `, after your ${fmtDay(plan.target)} target` : `, ahead of ${fmtDay(plan.target)}`)}
        </span>
      )}
      <span>{fmtMin(minutes)} a day</span>
      {st.streak > 1 && <span>{st.streak} plan days in a row</span>}
      {canFix && (
        <button
          type="button"
          className="font-semibold underline underline-offset-2"
          style={{ color: AMBER }}
          onClick={() => {
            const v = current(plan);
            p.save({ ...withSettings(plan, { sections: v.sections, minutes: st.needed!, off: v.off, pace: v.pace }, s.today) });
          }}
        >
          Make it {fmtMin(st.needed!)} a day
        </button>
      )}
    </div>
  );
}
