'use client';

import type { CSSProperties, ReactNode } from 'react';

/* Pieces shared by the Explain card (ExplainSelection.tsx) and its follow-up
   side chat (ExplainChat.tsx): the request helper, the safe light-markdown
   renderer, the quoted passage and the sparkle mark. */

export const UI_ATTR = 'data-explain-ui';
export const HIGHLIGHT = 'atlas-explain';
export const OFFLINE = 'You’re offline — explanations need a connection.';

export const elOf = (n: Node | null) => (n ? (n.nodeType === 1 ? (n as Element) : n.parentElement) : null);

/** How far below the top of the viewport the sticky top bar ends (0 in focus mode). */
export function topSafeNow() {
  const bar = document.querySelector('[data-chrome="topbar"]');
  return bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
}

/* CSS Custom Highlight API keeps the passage marked while the card or the chat
   is open, without the native selection (and on phones, its callout) hanging
   around. */
export function setHighlight(range: Range | null) {
  if (typeof CSS === 'undefined' || !('highlights' in CSS) || typeof Highlight === 'undefined') return false;
  try {
    if (range) CSS.highlights.set(HIGHLIGHT, new Highlight(range));
    else CSS.highlights.delete(HIGHLIGHT);
    return true;
  } catch {
    return false;
  }
}

/* ---------------------------------------------------------------- request */

export type Posted<T> = { ok: true; value: T } | { ok: false; error: string; retryable: boolean; status: number };

/** POST /api/explain. Resolves to null only when `signal` aborted it (nobody is
    waiting any more); every other failure becomes a reader-facing message. */
export async function postExplain<T>(
  body: Record<string, unknown>,
  pick: (data: Record<string, unknown>) => T | null,
  opts: { signal: AbortSignal; timeoutMs: number; empty: string; rateLimited: string; generic: string }
): Promise<Posted<T> | null> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, error: OFFLINE, retryable: true, status: 0 };
  }
  const { signal } = opts;
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, opts.timeoutMs);
  const forward = () => ctl.abort();
  signal.addEventListener('abort', forward);
  try {
    const res = await fetch('/api/explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    let data: Record<string, unknown> | null = null;
    try {
      data = await res.json();
    } catch {}
    const value = res.ok && data ? pick(data) : null;
    if (value !== null) return { ok: true, value };
    const error =
      typeof data?.error === 'string' && data.error.trim()
        ? data.error.trim()
        : res.ok
          ? opts.empty
          : res.status === 429
            ? opts.rateLimited
            : opts.generic;
    return { ok: false, error, retryable: res.ok || res.status === 429 || res.status >= 500, status: res.status };
  } catch {
    if (signal.aborted) return null;
    if (timedOut) return { ok: false, error: 'That took too long. Try again in a moment.', retryable: true, status: 0 };
    return { ok: false, error: OFFLINE, retryable: true, status: 0 };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', forward);
  }
}

/* ------------------------------------------------------ safe light markdown */

/* The model's text is never parsed as HTML: it becomes React text nodes, and
   only **bold**, `code` and blank-line paragraphs are given structure. */
const codeStyle = { whiteSpace: 'normal', overflowWrap: 'anywhere', fontSize: '0.84em' } as const;

function inlineCode(s: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /`([^`\n]+?)`/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    out.push(
      <code key={`${key}c${m.index}`} className="inline-code" style={codeStyle}>
        {m[1]}
      </code>
    );
    last = re.lastIndex;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

function inline(s: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*([^*\n]+?)\*\*|`([^`\n]+?)`/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    if (m[1] !== undefined) {
      out.push(
        <strong key={`${key}b${m.index}`} style={{ color: 'var(--text)', fontWeight: 600 }}>
          {inlineCode(m[1], `${key}b${m.index}`)}
        </strong>
      );
    } else {
      out.push(
        <code key={`${key}c${m.index}`} className="inline-code" style={codeStyle}>
          {m[2]}
        </code>
      );
    }
    last = re.lastIndex;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

export function LightMarkdown({ text, gap = '0.7em' }: { text: string; gap?: string }) {
  const paras = text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean);
  return (
    <>
      {paras.map((p, i) => (
        <p key={i} style={{ margin: i ? `${gap} 0 0` : 0 }}>
          {inline(p, String(i))}
        </p>
      ))}
    </>
  );
}

export const plain = (md: string) =>
  md
    .replace(/\*\*([^*\n]+?)\*\*/g, '$1')
    .replace(/`([^`\n]+?)`/g, '$1')
    .trim();

/* --------------------------------------------------------------- visuals */

/* A four-point sparkle; filled, so it reads at 12px. */
export function Sparkle({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 4.5c.5 4.6 2.9 7 7.5 7.5-4.6.5-7 2.9-7.5 7.5-.5-4.6-2.9-7-7.5-7.5 4.6-.5 7-2.9 7.5-7.5z" />
      <path d="M19 2.5c.2 1.4 1.1 2.3 2.5 2.5-1.4.2-2.3 1.1-2.5 2.5-.2-1.4-1.1-2.3-2.5-2.5 1.4-.2 2.3-1.1 2.5-2.5z" />
    </svg>
  );
}

/* An upward arrow for "send". */
export function SendArrow({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" />
    </svg>
  );
}

/** The selected passage, quoted in serif italic under an accent rule. */
export function PassageQuote({ text, style }: { text: string; style?: CSSProperties }) {
  return (
    <blockquote
      className="border-l-2 pl-2.5 text-[14.5px] italic leading-snug"
      title={text.length > 90 ? text : undefined}
      style={{
        margin: '6px 0 0',
        borderColor: 'color-mix(in srgb, var(--accent) 45%, transparent)',
        color: 'var(--text)',
        fontFamily: 'var(--font-serif)',
        display: '-webkit-box',
        WebkitLineClamp: 2,
        WebkitBoxOrient: 'vertical',
        overflow: 'hidden',
        overflowWrap: 'anywhere',
        ...style,
      }}
    >
      {text}
    </blockquote>
  );
}
