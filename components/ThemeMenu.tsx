'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { IconSun, IconMoon, IconCheck } from './Icons';

// Same list and colours as the app (ipad/app.js). Dusk, Mocha and Graphite sit
// between Light and Dark: each is applied as `dark` plus its own class, so every
// dark-mode rule still applies and only the palette changes.
export const THEMES = [
  { id: 'light', label: 'Light', bg: '#ffffff', fg: '#0d1117', note: 'Bright and crisp' },
  { id: 'sepia', label: 'Sepia', bg: '#f6f0e4', fg: '#2a2116', note: 'Warm paper' },
  { id: 'dusk', label: 'Dusk', bg: '#1f2530', fg: '#e6ebf2', note: 'Cool slate, softer than dark' },
  { id: 'mocha', label: 'Mocha', bg: '#2a2420', fg: '#f0e6d8', note: 'Warm brown, easy at night' },
  { id: 'graphite', label: 'Graphite', bg: '#2a2b2f', fg: '#ececef', note: 'Neutral grey' },
  { id: 'dark', label: 'Dark', bg: '#07090e', fg: '#e8eef7', note: 'Deepest contrast' },
] as const;

export type ThemeId = (typeof THEMES)[number]['id'];

const DARK_BASED: ThemeId[] = ['dusk', 'mocha', 'graphite', 'dark'];

function current(): ThemeId {
  const c = document.documentElement.classList;
  for (const t of ['dusk', 'mocha', 'graphite', 'sepia'] as const) if (c.contains(t)) return t;
  return c.contains('dark') ? 'dark' : 'light';
}

function apply(theme: ThemeId) {
  const c = document.documentElement.classList;
  c.toggle('dark', DARK_BASED.includes(theme));
  for (const t of ['sepia', 'dusk', 'mocha', 'graphite']) c.toggle(t, theme === t);
  try {
    localStorage.setItem('sd.theme', theme);
  } catch {}
}

export default function ThemeMenu() {
  const [theme, setTheme] = useState<ThemeId>('dark');
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => setTheme(current()), []);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const choose = (t: ThemeId) => {
    apply(t);
    setTheme(t);
    setOpen(false);
  };

  const isDark = DARK_BASED.includes(theme);

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        className="grid h-9 w-9 place-items-center rounded-lg border transition-colors"
        style={{
          borderColor: open ? 'var(--border-strong)' : 'var(--border)',
          background: 'var(--bg-soft)',
          color: 'var(--text-soft)',
        }}
        aria-label="Choose theme"
        title="Theme"
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <motion.span key={isDark ? 'd' : 'l'} initial={{ rotate: -90, opacity: 0 }} animate={{ rotate: 0, opacity: 1 }}>
          {isDark ? <IconMoon size={16} /> : <IconSun size={16} />}
        </motion.span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            aria-label="Theme"
            initial={{ opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 420, damping: 30 }}
            className="absolute right-0 top-[46px] w-[248px] overflow-hidden rounded-2xl border p-1.5"
            style={{ borderColor: 'var(--border-strong)', background: 'var(--panel)', boxShadow: 'var(--shadow-lg)' }}
          >
            <div
              className="px-2.5 pb-1.5 pt-1 text-[10.5px] font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-dim)' }}
            >
              Theme
            </div>
            {THEMES.map((t) => {
              const on = t.id === theme;
              return (
                <button
                  key={t.id}
                  role="menuitemradio"
                  aria-checked={on}
                  onClick={() => choose(t.id)}
                  className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-inset)]"
                  style={{ background: on ? 'var(--bg-inset)' : undefined }}
                >
                  <span
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border text-[12px] font-bold"
                    style={{ background: t.bg, color: t.fg, borderColor: 'var(--border-strong)' }}
                    aria-hidden
                  >
                    Aa
                  </span>
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block text-[13.5px] font-semibold" style={{ color: 'var(--text)' }}>
                      {t.label}
                    </span>
                    <span className="block truncate text-[11.5px]" style={{ color: 'var(--text-dim)' }}>
                      {t.note}
                    </span>
                  </span>
                  {on && (
                    <span style={{ color: 'var(--accent-text)' }}>
                      <IconCheck size={14} />
                    </span>
                  )}
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
