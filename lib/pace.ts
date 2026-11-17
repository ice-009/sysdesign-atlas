import { getAllTopics } from './content';

type Row = { slug: string; timeSpent: number };

/* How your logged time compares with the reading estimates, across every topic
   you have actually timed. Untimed topics are excluded — otherwise the average
   would just measure how much of the curriculum you have not started. */
export function pace(rows: Row[]) {
  const estimate = new Map(getAllTopics().map((t) => [t.slug, t.minutes * 60]));
  let seconds = 0;
  let estimateSeconds = 0;
  let topics = 0;

  for (const r of rows) {
    const est = estimate.get(r.slug);
    if (!est || r.timeSpent <= 0) continue;
    seconds += r.timeSpent;
    estimateSeconds += est;
    topics += 1;
  }

  return {
    topics,
    seconds,
    estimateSeconds,
    ratio: estimateSeconds ? seconds / estimateSeconds : null,
  };
}

/** The multiplier a study plan applies to reading estimates: your measured
    pace once three topics are timed, else the estimates as they are. */
export function planPace(rows: Row[]): number {
  const p = pace(rows);
  if (p.topics < 3 || !p.ratio) return 1;
  return Math.round(Math.min(3, Math.max(0.75, p.ratio)) * 100) / 100;
}
