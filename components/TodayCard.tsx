'use client';

import Link from 'next/link';
import Reveal from './Reveal';
import { IconArrow } from './Icons';
import { type PlanPayload, useStudyPlan } from './useStudyPlan';
import { AMBER, GREEN, carriedLabel, fmtDay, fmtMin, sectionOf, tint, topicHref, PRIMARY } from './plan-ui';

/* The dashboard's line to /plan: what today holds and the one thing to do
   next, or an invitation to make a plan. */
export default function TodayCard({ initial }: { initial: PlanPayload }) {
  const { sched, data, today } = useStudyPlan(initial);
  const box = 'mt-8 rounded-2xl border p-6';

  if (!today) return <div className={`${box} h-[132px]`} style={{ borderColor: 'var(--border)', background: 'var(--panel)' }} />;

  if (!data?.plan || !sched) {
    return (
      <Reveal>
        <Link href="/plan" className={`${box} card-glow flex flex-wrap items-center justify-between gap-4`} style={{ borderColor: 'var(--border)', background: 'var(--panel)' }}>
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-dim)' }}>
              Your plan
            </div>
            <div className="mt-1 text-[18px] font-bold" style={{ color: 'var(--text)' }}>
              Make a plan that fits your days
            </div>
            <p className="mt-1 text-[13.5px]" style={{ color: 'var(--text-soft)' }}>
              Pick what you’re preparing for and how long you have each day. Atlas hands you today’s list and moves anything unfinished to tomorrow.
            </p>
          </div>
          <span className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-[14px] font-bold" style={PRIMARY}>
            Make my plan <IconArrow size={15} />
          </span>
        </Link>
      </Reveal>
    );
  }

  const entries = sched.todayPlan.entries;
  const open = entries.filter((e) => !e.doneOn);
  const now = open[0];
  const carried = open.filter((e) => e.carried).length;
  const pct = entries.length ? Math.round(((entries.length - open.length) / entries.length) * 100) : 0;
  const sec = now && sectionOf(data.sections, now.topic.sec);

  return (
    <Reveal>
      <section className={box} style={{ borderColor: 'var(--border)', background: 'var(--panel)' }}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-dim)' }}>
              Today · {fmtDay(sched.today)}
            </div>
            <h2 className="mt-1 text-[19px] font-bold" style={{ color: 'var(--text)' }}>
              {!entries.length
                ? sched.stats.remaining
                  ? 'Day off'
                  : 'Your plan is complete'
                : open.length
                  ? `${open.length} to go · about ${fmtMin(open.reduce((a, e) => a + e.cost, 0))}`
                  : 'Done for today'}
            </h2>
            {carried > 0 && (
              <p className="mt-1 text-[13px] font-semibold" style={{ color: AMBER }}>
                {carried} from an earlier day, first
              </p>
            )}
          </div>
          <Link href="/plan" className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold" style={{ color: 'var(--accent-text)' }}>
            Open today’s plan <IconArrow size={13} />
          </Link>
        </div>

        {entries.length > 0 && (
          <div className="mt-4 h-1.5 overflow-hidden rounded-full" style={{ background: 'var(--bg-inset)' }}>
            <div className="h-full rounded-full" style={{ width: `${pct}%`, background: GREEN }} />
          </div>
        )}

        {now && (
          <Link
            href={topicHref(now.topic)}
            className="mt-4 flex items-center justify-between gap-3 rounded-xl border p-4 transition-colors hover:bg-[var(--bg-inset)]"
            style={{ borderColor: tint('var(--accent)', 40) }}
          >
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--accent-text)' }}>
                Now
              </div>
              <div className="mt-0.5 truncate text-[15.5px] font-bold" style={{ color: 'var(--text)' }}>
                {now.topic.title}
              </div>
              <div className="mt-0.5 text-[12.5px]" style={{ color: 'var(--text-dim)' }}>
                <span style={{ color: sec!.accent }}>{sec!.title}</span> · {fmtMin(now.cost)}
                {now.carried && <span style={{ color: AMBER }}> · {carriedLabel(now.since, sched.today)}</span>}
              </div>
            </div>
            <IconArrow size={18} />
          </Link>
        )}
      </section>
    </Reveal>
  );
}
