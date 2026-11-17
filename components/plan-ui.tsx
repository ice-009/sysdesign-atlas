import type { PlanSection } from './useStudyPlan';
import { diffDays, parseDay } from '@/lib/study-plan';

/* Small pieces shared by the study plan's pages: dates, durations, labels. */

export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const fmtMin = (m: number) => (m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)}h${m % 60 ? ` ${Math.round(m % 60)}m` : ''}`);
export const fmtDay = (day: string) => {
  const d = parseDay(day);
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
};
export function relDay(day: string, today: string) {
  const n = diffDays(today, day);
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  return fmtDay(day);
}
/** How long a topic has been carried: "from yesterday", "carried 3 days". */
export function carriedLabel(since: string, today: string) {
  const n = diffDays(since, today);
  return n <= 1 ? 'from yesterday' : `carried ${n} days`;
}

export const topicHref = (t: { sec: string; slug: string }) => `/learn/${t.sec}/${t.slug}`;

export function sectionOf(sections: PlanSection[] | undefined, slug: string): PlanSection {
  return sections?.find((s) => s.slug === slug) ?? { slug, title: slug, accent: '#38bdf8' };
}

export const AMBER = '#d97706';
export const GREEN = '#10b981';
export const ROSE = '#e11d48';

/** The app's primary button: the brand gradient with dark text. */
export const PRIMARY = { background: 'linear-gradient(135deg,#38bdf8,#a78bfa)', color: '#071018' } as const;

export const tint = (c: string, pct: number) => `color-mix(in srgb, ${c} ${pct}%, transparent)`;
// Mixed toward the text colour so a coloured label reads on light and dark alike.
export const ink = (c: string) => `color-mix(in srgb, ${c} 72%, var(--text))`;

export function Chip({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <span className="rounded-full px-2 py-px text-[11px] font-bold" style={{ color: ink(color), background: tint(color, 15) }}>
      {children}
    </span>
  );
}
