import { NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { currentUserId } from '@/lib/auth';
import { writeStudyPlan } from '@/lib/ipad-sync';
import { loadPlanData, planSections, planTopics, sectionSlugs, topicSlugs } from '@/lib/plan-data';
import { cleanPlan } from '@/lib/study-plan';

/* The reader's own study plan (lib/study-plan.ts). Today's list is worked
   out in the browser, which knows the reader's calendar day; this hands it
   the plan and when each topic was finished. ?topics=1 adds the topics and
   sections, for pages that don't already have them (the strip on a topic
   page). */

export async function GET(req: Request) {
  const userId = await currentUserId();
  if (!userId) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const data = await loadPlanData(userId);
  const withTopics = new URL(req.url).searchParams.get('topics') === '1';
  return NextResponse.json(withTopics ? { ...data, topics: planTopics(), sections: planSections() } : data);
}

// { plan: StudyPlan }  or  { plan: null } to delete it
export async function POST(req: Request) {
  const userId = await currentUserId();
  if (!userId) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!body || !('plan' in body)) return NextResponse.json({ error: 'plan required' }, { status: 400 });

  if (body.plan === null) {
    await writeStudyPlan(userId, null);
    return NextResponse.json({ ok: true, plan: null });
  }
  const plan = cleanPlan(body.plan, sectionSlugs(), topicSlugs());
  if (!plan) return NextResponse.json({ error: 'bad plan' }, { status: 400 });
  await writeStudyPlan(userId, plan as unknown as Prisma.InputJsonValue);
  return NextResponse.json({ ok: true, plan });
}
