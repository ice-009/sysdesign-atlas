import { redirect } from 'next/navigation';
import { currentUserId } from '@/lib/auth';
import { loadPlanData, planSections, planTopics } from '@/lib/plan-data';
import StudyPlanView from '@/components/StudyPlanView';

export const metadata = { title: 'Today — SysDesign Atlas' };
export const dynamic = 'force-dynamic';

// ?view=calendar or ?view=edit opens that tab; Today otherwise.
export default async function PlanPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view } = await searchParams;
  const userId = await currentUserId();
  if (!userId) redirect('/signin');
  const data = await loadPlanData(userId);

  return (
    <main className="mx-auto max-w-[920px] px-5 py-10 pb-24">
      <StudyPlanView initial={{ ...data, topics: planTopics(), sections: planSections() }} view={view} />
    </main>
  );
}
