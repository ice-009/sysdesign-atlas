import { prisma } from './prisma';
import { SECTIONS, getAllTopics } from './content';
import { readStudyPlan } from './ipad-sync';
import { planPace } from './pace';
import { cleanPlan, type Done, type PlanTopic, type StudyPlan } from './study-plan';

/* Server half of the reader's study plan (lib/study-plan.ts): the topics it
   draws from, and one reader's plan and progress, for /plan, the dashboard
   and /api/plan. */

export function planTopics(): PlanTopic[] {
  return getAllTopics().map((t) => ({ slug: t.slug, sec: t.section.slug, title: t.title, minutes: t.minutes, prereqs: t.prereqs }));
}

export function planSections() {
  return SECTIONS.map((s) => ({ slug: s.slug, title: s.title, accent: s.accent }));
}

export const sectionSlugs = () => new Set(SECTIONS.map((s) => s.slug));
export const topicSlugs = () => new Set(getAllTopics().map((t) => t.slug));

export type PlanData = {
  plan: StudyPlan | null;
  /** slug → finished at (ms; 0 when the time wasn't kept). */
  done: Done;
  /** slug → seconds read, for topics started and not finished. */
  started: Record<string, number>;
  /** Measured reading pace, the multiplier a new plan starts with. */
  pace: number;
};

export async function loadPlanData(userId: string): Promise<PlanData> {
  const [raw, rows] = await Promise.all([
    readStudyPlan(userId),
    prisma.progress.findMany({ where: { userId }, select: { slug: true, completed: true, completedAt: true, timeSpent: true } }),
  ]);
  const done: Done = {};
  const started: Record<string, number> = {};
  for (const r of rows) {
    if (r.completed) done[r.slug] = r.completedAt?.getTime() ?? 0;
    else if (r.timeSpent > 0) started[r.slug] = r.timeSpent;
  }
  return {
    plan: raw ? cleanPlan(raw, sectionSlugs(), topicSlugs()) : null,
    done,
    started,
    pace: planPace(rows),
  };
}
