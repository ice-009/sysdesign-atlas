'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { IconCheck, IconChevron } from './Icons';
import type { PlanSection } from './useStudyPlan';
import { AMBER, Chip, DAYS, GREEN, MONTHS_LONG, ROSE, fmtDay, fmtMin, relDay, sectionOf, tint, topicHref } from './plan-ui';
import { type Day, type DayStatus, type Schedule, type StudyPlan, current, dayKey, isOff, parseDay } from '@/lib/study-plan';

const STATUS: Partial<Record<DayStatus, { color: string; label: string }>> = {
  done: { color: GREEN, label: 'Finished' },
  partial: { color: AMBER, label: 'Partly done' },
  missed: { color: ROSE, label: 'Missed — moved on' },
};
// Monday first.
const WEEK = [1, 2, 3, 4, 5, 6, 0];
// Short enough for a calendar cell on a phone: 45m, 1h30.
const short = (m: number) => (m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}`);

/* The plan by month: how each past day went, today, and where the rest of
   the plan falls if each day's list gets done. Pick a day to see its topics. */
export default function PlanCalendar({ sched: s, plan, sections }: { sched: Schedule; plan: StudyPlan; sections: PlanSection[] }) {
  const [month, setMonth] = useState(() => s.today.slice(0, 7));
  const [picked, setPicked] = useState(s.today);

  const byDate = useMemo(() => {
    const m = new Map<string, Day>();
    for (const d of s.history) m.set(d.date, d);
    for (const d of s.future) m.set(d.date, d);
    return m;
  }, [s]);

  const first = parseDay(`${month}-01`);
  const lead = (first.getDay() + 6) % 7;
  const daysIn = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const cells: (string | null)[] = [...Array(lead).fill(null)];
  for (let n = 1; n <= daysIn; n++) cells.push(dayKey(new Date(first.getFullYear(), first.getMonth(), n, 12)));
  while (cells.length % 7) cells.push(null);

  const shift = (k: number) => {
    const d = new Date(first.getFullYear(), first.getMonth() + k, 1, 12);
    setMonth(dayKey(d).slice(0, 7));
  };
  const firstMonth = plan.start.slice(0, 7);
  const lastMonth = [s.finish, plan.target, s.today].filter(Boolean).sort().pop()!.slice(0, 7);

  // This month so far.
  const past = s.history.filter((d) => d.date.startsWith(month) && d.date < s.today);
  const tally = { done: 0, partial: 0, missed: 0 };
  for (const d of past) if (d.status === 'done' || d.status === 'partial' || d.status === 'missed') tally[d.status]++;

  const sel = byDate.get(picked);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.35fr_1fr]">
      <section className="min-w-0">
        <div className="mb-3 flex items-center justify-between">
          <button
            type="button"
            onClick={() => shift(-1)}
            disabled={month <= firstMonth}
            aria-label="Previous month"
            className="grid h-8 w-8 place-items-center rounded-lg border disabled:opacity-30"
            style={{ borderColor: 'var(--border)', color: 'var(--text-soft)' }}
          >
            <span className="rotate-180">
              <IconChevron size={14} />
            </span>
          </button>
          <div className="text-[16px] font-bold" style={{ color: 'var(--text)' }}>
            {MONTHS_LONG[first.getMonth()]} {first.getFullYear()}
          </div>
          <button
            type="button"
            onClick={() => shift(1)}
            disabled={month >= lastMonth}
            aria-label="Next month"
            className="grid h-8 w-8 place-items-center rounded-lg border disabled:opacity-30"
            style={{ borderColor: 'var(--border)', color: 'var(--text-soft)' }}
          >
            <IconChevron size={14} />
          </button>
        </div>

        <div className="grid grid-cols-7 gap-1 text-center sm:gap-1.5 text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-dim)' }}>
          {WEEK.map((d) => (
            <div key={d} className="pb-1">
              {DAYS[d]}
            </div>
          ))}
          {cells.map((date, k) => {
            if (!date) return <div key={`x${k}`} />;
            const d = byDate.get(date);
            const st = d && STATUS[d.status];
            const isToday = date === s.today;
            const future = date > s.today;
            const inPlan = date >= plan.start;
            const off = inPlan && (d?.status === 'off' || (future && !d && !!s.finish && date <= s.finish && isOff(date, current(plan).off)));
            const n = d?.entries.length ?? 0;
            const doneN = d ? d.entries.filter((e) => e.doneOn === date).length + d.extra.length : 0;
            const mark = date === plan.target ? 'Target' : date === s.finish ? 'Finish' : '';
            return (
              <button
                key={date}
                type="button"
                onClick={() => setPicked(date)}
                aria-pressed={picked === date}
                aria-label={`${fmtDay(date)}${st ? `, ${st.label}` : future && n ? `, ${n} planned` : ''}`}
                className="relative flex aspect-square min-w-0 flex-col items-start justify-between rounded-lg border p-1 text-left normal-case tracking-normal transition-colors sm:p-1.5"
                style={{
                  borderColor: picked === date ? 'var(--accent)' : isToday ? tint('var(--accent)', 55) : 'var(--border)',
                  borderWidth: picked === date || isToday ? 2 : 1,
                  background: st ? tint(st.color, 14) : future && n ? tint('var(--accent)', 6) : off ? 'var(--bg-inset)' : 'var(--panel)',
                  opacity: !inPlan && !isToday ? 0.45 : 1,
                }}
              >
                <span className="text-[13px] font-bold" style={{ color: isToday ? 'var(--accent-text)' : 'var(--text)' }}>
                  {parseDay(date).getDate()}
                </span>
                <span className="w-full truncate text-[10px] font-semibold sm:text-[10.5px]" style={{ color: st ? st.color : 'var(--text-dim)' }}>
                  {mark ||
                    (off
                      ? 'off'
                      : st
                        ? `${doneN}/${n || doneN}`
                        : isToday && n
                          ? `${doneN}/${n}`
                          : future && n
                            ? (
                                <>
                                  {n}
                                  <span className="hidden sm:inline"> · {short(d!.minutes)}</span>
                                </>
                              )
                            : '')}
                </span>
                {mark && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full" style={{ background: mark === 'Target' ? AMBER : GREEN }} />}
              </button>
            );
          })}
        </div>

        <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 text-[12px]" style={{ color: 'var(--text-dim)' }}>
          {Object.values(STATUS).map((x) => (
            <span key={x!.label} className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: tint(x!.color, 55) }} />
              {x!.label}
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: tint('var(--accent)', 25) }} />
            Planned
          </span>
        </div>
        {past.length > 0 && (
          <p className="mt-2 text-[12.5px]" style={{ color: 'var(--text-dim)' }}>
            {MONTHS_LONG[first.getMonth()]} so far: {tally.done} finished, {tally.partial} partly done, {tally.missed} missed.
          </p>
        )}
      </section>

      <section className="min-w-0 rounded-2xl border p-5" style={{ borderColor: 'var(--border)', background: 'var(--panel)' }}>
        <DayDetail date={picked} day={sel} s={s} plan={plan} sections={sections} />
      </section>
    </div>
  );
}

function DayDetail({ date, day, s, plan, sections }: { date: string; day?: Day; s: Schedule; plan: StudyPlan; sections: PlanSection[] }) {
  const past = date < s.today;
  const isToday = date === s.today;
  const head = (
    <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-dim)' }}>
      {fmtDay(date)}
      {isToday ? ' · today' : ''}
    </div>
  );

  if (date < plan.start) {
    return (
      <>
        {head}
        <p className="mt-2 text-[14px]" style={{ color: 'var(--text-dim)' }}>
          Before your plan started ({fmtDay(plan.start)}).
        </p>
      </>
    );
  }
  if (!day || (!day.entries.length && !day.extra.length)) {
    const why =
      day?.status === 'off' || (!day && date > s.today && s.finish && date < s.finish)
        ? 'A day off.'
        : date > s.today && (!s.finish || date > s.finish)
          ? 'After your plan ends.'
          : 'Nothing was planned.';
    return (
      <>
        {head}
        <p className="mt-2 text-[14px]" style={{ color: 'var(--text-dim)' }}>
          {why}
          {date === plan.target && ' Your target date.'}
        </p>
      </>
    );
  }

  const doneHere = day.entries.filter((e) => e.doneOn === date).length;
  const summary = past
    ? doneHere === day.entries.length
      ? `All ${day.entries.length} finished.`
      : `${doneHere} of ${day.entries.length} finished${day.entries.length - doneHere ? ` — the rest moved to the next study day` : ''}.`
    : isToday
      ? `${doneHere} of ${day.entries.length} finished so far.`
      : `${day.entries.length} planned · about ${fmtMin(day.minutes)}, if every day before it goes to plan.`;

  return (
    <>
      {head}
      <p className="mt-1.5 text-[14px]" style={{ color: 'var(--text-soft)' }}>
        {summary}
        {date === plan.target && ' Your target date.'}
        {date === s.finish && ' Your plan’s last day.'}
      </p>
      <ul className="mt-3">
        {day.entries.map((e) => {
          const sec = sectionOf(sections, e.topic.sec);
          const fin = e.doneOn === date;
          const later = e.doneOn && e.doneOn > date;
          return (
            <li key={e.topic.slug} className="flex items-start gap-2.5 py-2.5" style={{ borderTop: '1px solid var(--border)' }}>
              <span
                className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full"
                style={{ background: fin ? GREEN : later ? tint(GREEN, 25) : 'var(--bg-inset)', color: fin ? '#fff' : GREEN }}
              >
                {(fin || later) && <IconCheck size={11} />}
              </span>
              <div className="min-w-0 flex-1">
                <Link href={topicHref(e.topic)} className="text-[14px] font-semibold leading-snug hover:underline" style={{ color: 'var(--text)' }}>
                  {e.topic.title}
                </Link>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]" style={{ color: 'var(--text-dim)' }}>
                  <span style={{ color: sec.accent }}>{sec.title}</span>
                  <span>· {fmtMin(e.cost)}</span>
                  {e.carried && <Chip color={AMBER}>from {relDay(e.since, s.today)}</Chip>}
                  {later && <span>finished {relDay(e.doneOn!, s.today)}</span>}
                  {past && !e.doneOn && <span style={{ color: AMBER }}>still open</span>}
                </div>
              </div>
            </li>
          );
        })}
        {day.extra.map((e) => (
          <li key={e.topic.slug} className="flex items-center gap-2.5 py-2.5 text-[14px]" style={{ borderTop: '1px solid var(--border)', color: 'var(--text-soft)' }}>
            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full" style={{ background: tint(GREEN, 25), color: GREEN }}>
              <IconCheck size={11} />
            </span>
            <span className="flex-1">{e.topic.title}</span>
            <Chip color={GREEN}>read ahead</Chip>
          </li>
        ))}
      </ul>
    </>
  );
}
