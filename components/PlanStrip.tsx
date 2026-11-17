'use client';

import Link from 'next/link';
import { IconArrow, IconCheck } from './Icons';
import { useStudyPlan } from './useStudyPlan';
import { GREEN, fmtMin, tint, topicHref, PRIMARY } from './plan-ui';

/* At the end of a topic that's on today's plan: how today is going and the
   plan's next topic, so finishing one leads straight to the next instead of
   back to the curriculum. Shows nothing on topics that aren't on today's list. */
export default function PlanStrip({ slug }: { slug: string }) {
  const { sched } = useStudyPlan();
  if (!sched) return null;
  const entries = sched.todayPlan.entries;
  const here = entries.find((e) => e.topic.slug === slug);
  if (!here) return null;

  const done = entries.filter((e) => e.doneOn).length;
  const next = entries.find((e) => !e.doneOn && e.topic.slug !== slug);
  const pct = Math.round((done / entries.length) * 100);

  return (
    <aside className="mt-10 rounded-2xl border p-5" style={{ borderColor: tint('var(--accent)', 40), background: tint('var(--accent)', 5) }}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/plan" className="text-[11px] font-bold uppercase tracking-wider hover:underline" style={{ color: 'var(--accent-text)' }}>
            Today’s plan · {done} of {entries.length} done
          </Link>
          <div className="mt-2 h-1.5 w-48 overflow-hidden rounded-full" style={{ background: 'var(--bg-inset)' }}>
            <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${pct}%`, background: GREEN }} />
          </div>
        </div>
        {next ? (
          <Link
            href={topicHref(next.topic)}
            className="inline-flex max-w-full items-center gap-2 rounded-xl px-4 py-2.5 text-[14px] font-bold"
            style={PRIMARY}
          >
            <span className="truncate">
              {here.doneOn ? 'Next' : 'Then'}: {next.topic.title}
            </span>
            <span className="shrink-0 font-normal opacity-80">· {fmtMin(next.cost)}</span>
            <IconArrow size={15} />
          </Link>
        ) : here.doneOn ? (
          <Link href="/plan" className="inline-flex items-center gap-2 text-[14px] font-bold" style={{ color: GREEN }}>
            <IconCheck size={15} /> That’s today’s plan done
          </Link>
        ) : (
          <span className="text-[13.5px] font-semibold" style={{ color: 'var(--text-soft)' }}>
            Last one for today
          </span>
        )}
      </div>
    </aside>
  );
}
