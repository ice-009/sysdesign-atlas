/* The reader's own study plan: which topics, how much a day, and what that
   means for today.

   Unlike the HLD + LLD tracker plan (lib/prep.ts), nothing here is fixed to a
   date. The reader picks the sections they want, a daily time budget, days
   off and an optional finish-by date; the plan is the queue of topics they
   haven't finished, prerequisites first, and each day takes from it:

     1. whatever the previous study day held and didn't get finished, first;
     2. then the next topics in the queue, while the day stays within budget
        (a topic goes to tomorrow once more than half of it would sit over).

   So a skipped topic, or one read halfway, is at the top of the next day's
   list, and everything after it shifts back by a day. A day missed entirely
   hands the same list on unchanged: missed work never piles up into one
   impossible day.

   The schedule is replayed from the plan's first day each time, using when
   each topic was actually finished. Settings are kept as versions, each in
   force from the day it was saved, so changing the budget or the sections
   reshapes today and the future but never rewrites a day already lived.

   A day's list is worked out as of that morning: finishing a topic ticks it
   off where it stands instead of pulling the next one in. Reading ahead is
   fine; it shows as extra on the day it was done and leaves the queue.

   Pure and dependency-free, like lib/prep.ts, so the offline app can use the
   same file. Days are local calendar days, written 'YYYY-MM-DD'. */

export type PlanTopic = { slug: string; sec: string; title: string; minutes: number; prereqs: string[] };

/** One set of choices, in force from `from` until the next version. `pace`
    scales the reading estimates to this reader's measured speed. */
export type Version = { from: string; sections: string[]; minutes: number; off: number[]; pace: number };

export type StudyPlan = {
  v: 1;
  /** The plan's first day. */
  start: string;
  versions: Version[];
  /** Topics the reader took out of the plan. */
  skip: string[];
  /** Optional finish-by date. */
  target: string | null;
  upd?: number;
};

/** slug → when it was finished (ms). Absent: not finished. */
export type Done = Record<string, number>;

export type Entry = {
  topic: PlanTopic;
  /** Minutes this reader is expected to need. */
  cost: number;
  /** First day it was on a list. */
  since: string;
  /** On an earlier day's list and not finished there. */
  carried: boolean;
  /** Day it was finished, if it has been. */
  doneOn: string | null;
};

export type DayStatus = 'before' | 'off' | 'done' | 'partial' | 'missed' | 'free' | 'today' | 'planned';

export type Day = {
  date: string;
  status: DayStatus;
  entries: Entry[];
  /** Finished on this day without being on its list (read ahead). */
  extra: Entry[];
  minutes: number;
};

export type Settings = Omit<Version, 'from'>;

export const MIN_BUDGET = 10;
export const MAX_BUDGET = 480;
const MAX_VERSIONS = 40;
const MAX_PROJECTION = 3 * 366;

/* ---------- days ---------- */

const pad = (n: number) => String(n).padStart(2, '0');

export function parseDay(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
}
export function dayKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function addDays(s: string, n: number): string {
  const d = parseDay(s);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}
/** b − a in whole days. */
export function diffDays(a: string, b: string): number {
  return Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 864e5);
}
export const weekday = (s: string) => parseDay(s).getDay();

export function isOff(day: string, off: number[]): boolean {
  return off.length > 0 && off.length < 7 && off.includes(weekday(day));
}
export function studyDaysBetween(from: string, to: string, off: number[]): number {
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (!isOff(d, off)) n++;
  return n;
}

/* ---------- the plan's settings ---------- */

export function versionOn(plan: StudyPlan, day: string): Version {
  let v = plan.versions[0];
  for (const x of plan.versions) if (x.from <= day) v = x;
  return v;
}
export const current = (plan: StudyPlan) => plan.versions[plan.versions.length - 1];

/** A new plan starting today. */
export function newPlan(settings: Settings, today: string, target: string | null = null, skip: string[] = []): StudyPlan {
  return { v: 1, start: today, versions: [{ from: today, ...settings }], skip, target };
}

/** The plan with new settings from today on; earlier days keep theirs. */
export function withSettings(plan: StudyPlan, settings: Settings, today: string): StudyPlan {
  const from = today < plan.start ? plan.start : today;
  const versions = plan.versions.filter((v) => v.from < from);
  versions.push({ from, ...settings });
  // Past the cap, history starts at the oldest version kept.
  const kept = versions.slice(-MAX_VERSIONS);
  return { ...plan, start: kept[0].from < plan.start ? plan.start : kept[0].from, versions: kept };
}

/* ---------- the queue ---------- */

const costOf = (t: PlanTopic, pace: number) => Math.max(1, Math.round(t.minutes * pace));

/* The chosen sections' topics in curriculum order, minus skipped ones, with
   any prerequisite that's also in the queue moved ahead of the topic that
   needs it. */
export function queueFor(topics: PlanTopic[], sections: string[], skip: string[]): PlanTopic[] {
  const chosen = new Set(sections);
  const skipped = new Set(skip);
  const list = topics.filter((t) => chosen.has(t.sec) && !skipped.has(t.slug));
  const bySlug = new Map(list.map((t) => [t.slug, t]));
  const out: PlanTopic[] = [];
  const seen = new Set<string>();
  const visit = (t: PlanTopic, path: Set<string>) => {
    if (seen.has(t.slug) || path.has(t.slug)) return;
    path.add(t.slug);
    for (const p of t.prereqs) {
      const pre = bySlug.get(p);
      if (pre) visit(pre, path);
    }
    path.delete(t.slug);
    seen.add(t.slug);
    out.push(t);
  };
  for (const t of list) visit(t, new Set());
  return out;
}

/* ---------- the schedule ---------- */

export type Schedule = {
  today: string;
  /** Past days and today, oldest first. */
  history: Day[];
  todayPlan: Day;
  /** Study days after today, if everything on each list gets finished. */
  future: Day[];
  /** Day the last topic is expected to be finished; null when nothing's left. */
  finish: string | null;
  stats: {
    total: number;
    done: number;
    remaining: number;
    remainingMinutes: number;
    /** Minutes a day needed to finish by the target, counting from today. */
    needed: number | null;
    /** Study days in a row, ending yesterday or today, with the list finished. */
    streak: number;
    carried: number;
  };
};

export function schedule(plan: StudyPlan, topics: PlanTopic[], doneAt: Done, today: string = dayKey()): Schedule {
  const doneDay = new Map<string, string>();
  for (const [slug, at] of Object.entries(doneAt)) doneDay.set(slug, at > 0 ? dayKey(new Date(at)) : '0000-00-00');
  const finishedBefore = (slug: string, day: string) => {
    const d = doneDay.get(slug);
    return d !== undefined && d < day;
  };

  // One queue per version, built once.
  const queues = new Map<Version, PlanTopic[]>();
  const queueOf = (v: Version) => {
    let q = queues.get(v);
    if (!q) queues.set(v, (q = queueFor(topics, v.sections, plan.skip)));
    return q;
  };

  const since = new Map<string, string>();
  const entryFor = (t: PlanTopic, v: Version, day: string): Entry => ({
    topic: t,
    cost: costOf(t, v.pace),
    since: since.get(t.slug) || day,
    carried: (since.get(t.slug) || day) < day,
    doneOn: doneDay.get(t.slug) ?? null,
  });

  // Fill a day: what's carried, then the queue while the day has room.
  const fill = (carry: PlanTopic[], v: Version, skipSlug: (s: string) => boolean) => {
    const list = [...carry];
    const on = new Set(list.map((t) => t.slug));
    let load = list.reduce((a, t) => a + costOf(t, v.pace), 0);
    for (const t of queueOf(v)) {
      if (load >= v.minutes) break;
      if (on.has(t.slug) || skipSlug(t.slug)) continue;
      const c = costOf(t, v.pace);
      if (list.length && load + c / 2 > v.minutes) break;
      list.push(t);
      on.add(t.slug);
      load += c;
    }
    return list;
  };

  /* ---- replay every day from the start through today ---- */
  const history: Day[] = [];
  let carry: PlanTopic[] = [];
  const startDay = plan.start;
  for (let d = startDay; d <= today; d = addDays(d, 1)) {
    const v = versionOn(plan, d);
    const inQueue = new Set(queueOf(v).map((t) => t.slug));
    const extraOn = (list: PlanTopic[]) => {
      const on = new Set(list.map((t) => t.slug));
      return queueOf(v)
        .filter((t) => doneDay.get(t.slug) === d && !on.has(t.slug))
        .map((t) => entryFor(t, v, d));
    };

    // Taken out of the plan, or finished on an earlier day: off the list.
    carry = carry.filter((t) => inQueue.has(t.slug) && !finishedBefore(t.slug, d));

    if (isOff(d, v.off)) {
      history.push({ date: d, status: d === today ? 'today' : 'off', entries: [], extra: extraOn([]), minutes: 0 });
      continue;
    }

    const list = fill(carry, v, (s) => finishedBefore(s, d));
    for (const t of list) if (!since.has(t.slug)) since.set(t.slug, d);
    const entries = list.map((t) => entryFor(t, v, d));
    const extra = extraOn(list);
    const doneThere = entries.filter((e) => e.doneOn === d).length;
    let status: DayStatus;
    if (d === today) status = 'today';
    else if (!entries.length) status = extra.length ? 'done' : 'free';
    else if (doneThere === entries.length) status = 'done';
    else if (doneThere || extra.length) status = 'partial';
    else status = 'missed';
    history.push({ date: d, status, entries, extra, minutes: entries.reduce((a, e) => a + e.cost, 0) });

    // What's left at the end of the day moves to the next study day.
    carry = list.filter((t) => {
      const fin = doneDay.get(t.slug);
      return fin === undefined || fin > d;
    });
  }

  const todayPlan: Day =
    history[history.length - 1]?.date === today
      ? history[history.length - 1]
      : { date: today, status: 'before', entries: [], extra: [], minutes: 0 };

  /* ---- project forward, assuming each day's list gets finished ---- */
  const v = current(plan);
  const assumed = new Set<string>([...doneDay.keys(), ...todayPlan.entries.map((e) => e.topic.slug)]);
  const future: Day[] = [];
  let finish: string | null = null;
  const queue = queueOf(v);
  const leftAfterToday = queue.filter((t) => !assumed.has(t.slug));
  // Nothing after today: the plan ends today, or has already ended.
  if (!leftAfterToday.length) finish = todayPlan.entries.some((e) => !e.doneOn) ? today : null;
  for (let k = 1, d = addDays(today, 1); k <= MAX_PROJECTION && leftAfterToday.some((t) => !assumed.has(t.slug)); k++, d = addDays(d, 1)) {
    if (d < plan.start) continue;
    const fv = versionOn(plan, d);
    if (isOff(d, fv.off)) continue;
    const list = fill([], fv, (s) => assumed.has(s));
    if (!list.length) break;
    for (const t of list) assumed.add(t.slug);
    future.push({
      date: d,
      status: 'planned',
      entries: list.map((t) => ({ topic: t, cost: costOf(t, fv.pace), since: d, carried: false, doneOn: null })),
      extra: [],
      minutes: list.reduce((a, t) => a + costOf(t, fv.pace), 0),
    });
    finish = d;
  }

  /* ---- numbers ---- */
  const total = queue.length;
  const done = queue.filter((t) => doneDay.has(t.slug)).length;
  const remainingTopics = queue.filter((t) => !doneDay.has(t.slug));
  const remainingMinutes = remainingTopics.reduce((a, t) => a + costOf(t, v.pace), 0);
  let needed: number | null = null;
  if (plan.target && remainingTopics.length) {
    const from = today < plan.start ? plan.start : today;
    const days = plan.target >= from ? studyDaysBetween(from, plan.target, v.off) : 0;
    needed = days > 0 ? Math.ceil(remainingMinutes / days) : null;
  }
  let streak = 0;
  for (let k = history.length - 1; k >= 0; k--) {
    const h = history[k];
    if (h.status === 'off' || h.status === 'free') continue;
    if (h.status === 'today') {
      if (h.entries.length && h.entries.every((e) => e.doneOn === today)) streak++;
      continue;
    }
    if (h.status === 'done') streak++;
    else break;
  }

  return {
    today,
    history,
    todayPlan,
    future,
    finish,
    stats: {
      total,
      done,
      remaining: remainingTopics.length,
      remainingMinutes,
      needed,
      streak,
      carried: todayPlan.entries.filter((e) => e.carried).length,
    },
  };
}

/** When the plan would finish with these settings, without saving them. */
export function previewFinish(topics: PlanTopic[], doneAt: Done, settings: Settings, today: string, skip: string[] = []) {
  const s = schedule(newPlan(settings, today, null, skip), topics, doneAt, today);
  return { finish: s.finish, remaining: s.stats.remaining, minutes: s.stats.remainingMinutes };
}

/* ---------- input from outside (the website's API) ---------- */

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (v: unknown): v is string => typeof v === 'string' && DAY_RE.test(v) && dayKey(parseDay(v)) === v;

function cleanVersion(input: unknown, sections: Set<string>): Version | null {
  if (!input || typeof input !== 'object') return null;
  const i = input as Record<string, unknown>;
  if (!isDay(i.from)) return null;
  const secs = Array.isArray(i.sections) ? [...new Set(i.sections.filter((s): s is string => typeof s === 'string' && sections.has(s)))] : [];
  if (!secs.length) return null;
  const minutes = Math.round(Number(i.minutes));
  if (!(minutes >= MIN_BUDGET && minutes <= MAX_BUDGET)) return null;
  const off = Array.isArray(i.off) ? [...new Set(i.off.filter((d): d is number => Number.isInteger(d) && d >= 0 && d < 7))].sort() : [];
  const pace = Number(i.pace);
  return {
    from: i.from,
    sections: secs,
    minutes,
    off: off.length >= 7 ? [] : off,
    pace: pace >= 0.5 && pace <= 4 ? Math.round(pace * 100) / 100 : 1,
  };
}

/** A plan as stored: known fields only, each within bounds; null if unusable. */
export function cleanPlan(input: unknown, sections: Set<string>, slugs: Set<string>): StudyPlan | null {
  if (!input || typeof input !== 'object') return null;
  const i = input as Record<string, unknown>;
  if (!isDay(i.start) || !Array.isArray(i.versions)) return null;
  const versions = i.versions
    .map((v) => cleanVersion(v, sections))
    .filter((v): v is Version => !!v)
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))
    .filter((v, k, all) => k === all.length - 1 || all[k + 1].from !== v.from)
    .slice(-MAX_VERSIONS);
  if (!versions.length) return null;
  const skip = Array.isArray(i.skip) ? [...new Set(i.skip.filter((s): s is string => typeof s === 'string' && slugs.has(s)))] : [];
  const start = versions[0].from > i.start ? versions[0].from : i.start;
  // The first version covers everything from the start.
  versions[0] = { ...versions[0], from: start };
  return { v: 1, start, versions, skip, target: isDay(i.target) ? i.target : null, upd: Date.now() };
}

/* ---------- ready-made choices ---------- */

export const PRESETS: { key: string; label: string; blurb: string; sections: string[] }[] = [
  {
    key: 'hld',
    label: 'System design interviews',
    blurb: 'Foundations, building blocks, distributed systems, data, case studies',
    sections: ['fundamentals', 'building-blocks', 'distributed', 'data', 'case-studies', 'appendix'],
  },
  { key: 'lld', label: 'Low-level design', blurb: 'Objects, interfaces, concurrency and the classic LLD problems', sections: ['lld', 'hld-bridge'] },
  {
    key: 'both',
    label: 'HLD + LLD interviews',
    blurb: 'Both rounds, background first',
    sections: ['fundamentals', 'building-blocks', 'distributed', 'data', 'case-studies', 'lld', 'hld-bridge', 'appendix'],
  },
  { key: 'ai', label: 'AI systems', blurb: 'Models as systems, the hardware under them, and the products on top', sections: ['ai-foundations', 'ai-infra', 'ai-systems'] },
  { key: 'all', label: 'Everything', blurb: 'The whole curriculum, in order', sections: [] },
];
