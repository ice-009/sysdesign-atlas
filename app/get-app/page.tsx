import Link from 'next/link';
import { getStats } from '@/lib/content';
import Reveal from '@/components/Reveal';
import {
  IconArrow,
  IconCheck,
  IconMonitor,
  IconPhone,
  IconShare,
  IconWifiOff,
} from '@/components/Icons';

export const metadata = {
  title: 'Get the app — SysDesign Atlas',
  description:
    'Install SysDesign Atlas on Android, iPhone, iPad or desktop and study the whole curriculum offline.',
};

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span
        className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full font-mono text-[12px] font-bold"
        style={{ background: 'var(--bg-inset)', color: 'var(--text)' }}
      >
        {n}
      </span>
      <span className="min-w-0 text-[15px] leading-relaxed" style={{ color: 'var(--text-soft)' }}>
        {children}
      </span>
    </li>
  );
}

function Card({
  icon,
  accent,
  title,
  subtitle,
  children,
}: {
  icon: React.ReactNode;
  accent: string;
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className="flex h-full min-w-0 flex-col rounded-2xl border p-5 sm:p-6"
      style={{ borderColor: 'var(--border)', background: 'var(--panel)' }}
    >
      <div className="flex items-center gap-3">
        <span
          className="grid h-10 w-10 shrink-0 place-items-center rounded-xl"
          style={{ background: `color-mix(in srgb, ${accent} 14%, transparent)`, color: accent }}
        >
          {icon}
        </span>
        <div className="min-w-0">
          <h2 className="text-[18px] font-bold tracking-tight" style={{ color: 'var(--text)' }}>
            {title}
          </h2>
          <p className="text-[13px]" style={{ color: 'var(--text-dim)' }}>
            {subtitle}
          </p>
        </div>
      </div>
      <div className="mt-5 flex flex-1 flex-col gap-4">{children}</div>
    </section>
  );
}

const strong = { color: 'var(--text)' } as const;

export default function GetAppPage() {
  const stats = getStats();

  const features = [
    `All ${stats.topics} topics, readable with no connection — on a flight, a train, anywhere`,
    'Review: your recall cards, scheduled with spaced repetition so they stick',
    'Guess-first boxes that save your answers, and “Check yourself” cards on every page',
    'Highlights and notes, with Apple Pencil or a finger',
    'Your HLD + LLD plan, timers and notes',
    'Progress, highlights and reviews sync with this website when you sign in',
  ];

  return (
    <main className="mx-auto w-full max-w-[1100px] px-4 pb-24 pt-12 sm:px-5 lg:pt-16">
      <Reveal>
        <span
          className="inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-[12.5px] font-semibold"
          style={{
            borderColor: 'color-mix(in srgb, var(--accent) 30%, transparent)',
            background: 'color-mix(in srgb, var(--accent) 8%, transparent)',
            color: 'var(--accent-text)',
          }}
        >
          <IconWifiOff size={14} />
          Works offline · free
        </span>
      </Reveal>

      <Reveal delay={0.05}>
        <h1
          className="mt-5 text-[clamp(2.1rem,5vw,3.4rem)] font-extrabold leading-[1.05] tracking-[-0.03em]"
          style={{ color: 'var(--text)' }}
        >
          Get the app
        </h1>
      </Reveal>

      <Reveal delay={0.1}>
        <p className="mt-4 max-w-[62ch] text-[17px] leading-relaxed" style={{ color: 'var(--text-soft)' }}>
          The whole curriculum as an app on your phone, tablet or computer. It downloads everything
          once, then works with no connection at all — and keeps your progress in step with this
          site when you&apos;re online.
        </p>
      </Reveal>

      <Reveal delay={0.15}>
        <ul className="mt-8 grid gap-2.5 sm:grid-cols-2">
          {features.map((f) => (
            <li key={f} className="flex items-start gap-2.5">
              <span className="mt-[3px] shrink-0" style={{ color: 'var(--accent)' }}>
                <IconCheck size={14} strokeWidth={3} />
              </span>
              <span className="text-[14.5px] leading-snug" style={{ color: 'var(--text-soft)' }}>
                {f}
              </span>
            </li>
          ))}
        </ul>
      </Reveal>

      <div className="mt-12 grid gap-5 lg:grid-cols-3">
        <Reveal className="min-w-0">
          <Card
            icon={<IconPhone size={20} />}
            accent="#4ade80"
            title="Android"
            subtitle="Chrome · Install app"
          >
            <div>
              <p className="text-[13px] font-semibold uppercase tracking-[0.08em]" style={{ color: 'var(--text-dim)' }}>
                Install from Chrome
              </p>
              <ol className="mt-3 grid gap-3">
                <Step n={1}>
                  Open the app in <span style={strong}>Chrome</span>.
                </Step>
                <Step n={2}>
                  Tap <span style={strong}>Install app</span> when it&apos;s offered, or open the{' '}
                  <span style={strong}>⋮</span> menu and choose{' '}
                  <span style={strong}>Install app</span> (or{' '}
                  <span style={strong}>Add to Home screen</span>).
                </Step>
                <Step n={3}>
                  Open <span style={strong}>Atlas</span> from your app drawer once while online so it
                  can download everything.
                </Step>
              </ol>
            </div>

            <Link
              href="/ipad/"
              className="mt-auto inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-[14.5px] font-semibold transition-colors"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text)', background: 'var(--bg-soft)' }}
            >
              Open the app in Chrome
              <IconArrow size={15} />
            </Link>
          </Card>
        </Reveal>

        <Reveal delay={0.05} className="min-w-0">
          <Card
            icon={<IconShare size={20} />}
            accent="#38bdf8"
            title="iPhone & iPad"
            subtitle="Safari · Add to Home Screen"
          >
            <ol className="grid gap-3">
              <Step n={1}>
                Open the app in <span style={strong}>Safari</span>.
              </Step>
              <Step n={2}>
                Tap <span style={strong}>Share</span>{' '}
                <span className="inline-block align-[-2px]" style={{ color: 'var(--text-dim)' }}>
                  <IconShare size={15} />
                </span>{' '}
                in the toolbar.
              </Step>
              <Step n={3}>
                Choose <span style={strong}>Add to Home Screen</span>, keep{' '}
                <span style={strong}>Open as Web App</span> on, and tap{' '}
                <span style={strong}>Add</span>.
              </Step>
              <Step n={4}>
                Open <span style={strong}>Atlas</span> from your Home Screen once while online and
                wait for <span style={strong}>Available offline</span>.
              </Step>
            </ol>

            <Link
              href="/ipad/"
              className="mt-auto inline-flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-[14.5px] font-bold text-[#071018] transition-transform hover:scale-[1.02]"
              style={{ background: 'linear-gradient(135deg,#38bdf8,#a78bfa)' }}
            >
              Open the app in Safari
              <IconArrow size={15} />
            </Link>
          </Card>
        </Reveal>

        <Reveal delay={0.1} className="min-w-0">
          <Card
            icon={<IconMonitor size={20} />}
            accent="#a78bfa"
            title="Desktop"
            subtitle="Chrome or Edge on Mac, Windows, Linux"
          >
            <ol className="grid gap-3">
              <Step n={1}>
                Open the app in <span style={strong}>Chrome</span> or{' '}
                <span style={strong}>Edge</span>.
              </Step>
              <Step n={2}>
                Click the <span style={strong}>install</span> icon at the right of the address bar
                (a monitor with a down arrow), then <span style={strong}>Install</span>.
              </Step>
              <Step n={3}>
                It opens in its own window and appears with your other apps — still works offline.
              </Step>
            </ol>

            <Link
              href="/ipad/"
              className="mt-auto inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-[14.5px] font-semibold transition-colors"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text)', background: 'var(--bg-soft)' }}
            >
              Open the app
              <IconArrow size={15} />
            </Link>
          </Card>
        </Reveal>
      </div>

      <Reveal>
        <p className="mt-10 max-w-[70ch] text-[14px] leading-relaxed" style={{ color: 'var(--text-dim)' }}>
          The app is the same curriculum as this site, packaged to run on its own. Sign in inside the
          app to sync progress, highlights and your Review deck; signed-in devices are listed on your{' '}
          <Link href="/account" className="underline underline-offset-2" style={{ color: 'var(--text-soft)' }}>
            account page
          </Link>
          , where you can sign one out.
        </p>
      </Reveal>
    </main>
  );
}
