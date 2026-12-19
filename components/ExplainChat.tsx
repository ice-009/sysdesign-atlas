'use client';

import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type CSSProperties } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { IconX } from './Icons';
import { LightMarkdown, PassageQuote, SendArrow, Sparkle, UI_ATTR, postExplain, topSafeNow } from './explain-ui';

/* The follow-up side chat for an explained passage.

   It opens from the Explain card once the explanation is in, and sits beside
   the lesson rather than over it: a drawer on the right on wider screens (no
   scrim, so the reader can keep reading and scrolling), a tall sheet on a
   phone. The explanation is the first message; every question sends the whole
   conversation, since the server keeps nothing.

   Conversations live in memory for the session, keyed like the explanation
   cache, so reopening the same passage picks up where the reader left off.
   A reply that arrives after the panel was closed is still kept. */

export type ChatSession = {
  id: number; // bumps whenever the chat is opened or switched, to refocus / send
  key: string; // the explanation cache key for this selection
  text: string;
  context: string;
  section: string;
  topic: string;
  explanation: string;
  draft: string; // carried over from the card's follow-up field
  send: boolean; // send `draft` straight away
};

const MAX_MESSAGES = 20; // the server's limit, explanation included
const MAX_QUESTION = 1000;
const TIMEOUT_MS = 30_000;
const SHEET_BELOW = 640;
const WIDE = 1024;
const LINE = 22; // composer line height
const MAX_ROWS = 5;
const PIN_SLACK = 64; // "at the bottom" if within this many px of it

const SUGGESTIONS = ['Give me an example', 'Explain it more simply', 'How is this used in real systems?'];

type Msg = { id: number; role: 'user' | 'assistant'; text: string };
type Thread = {
  msgs: Msg[]; // everything after the explanation
  status: 'idle' | 'waiting' | 'error';
  error?: string;
  retryable?: boolean;
  gen: number; // bumps per request and on "New chat", so a stale reply can't land
};

const EMPTY: Thread = { msgs: [], status: 'idle', gen: 0 };
const threads = new Map<string, Thread>();
const listeners = new Set<() => void>();
let msgSeq = 0;

const getThread = (key: string) => threads.get(key) ?? EMPTY;
function putThread(key: string, t: Thread) {
  threads.set(key, t);
  listeners.forEach((l) => l());
}

/** The answered part of a thread: a trailing question without a reply (it
    failed) is dropped, so asking again replaces it. */
const answered = (msgs: Msg[]) => (msgs.length && msgs[msgs.length - 1].role === 'user' ? msgs.slice(0, -1) : msgs);

function request(s: ChatSession, msgs: Msg[]) {
  const cur = getThread(s.key);
  const gen = cur.gen + 1;
  putThread(s.key, { msgs, status: 'waiting', gen });
  void postExplain(
    {
      text: s.text,
      context: s.context || undefined,
      topic: s.topic || undefined,
      section: s.section || undefined,
      messages: [{ role: 'assistant', text: s.explanation }, ...msgs.map(({ role, text }) => ({ role, text }))],
    },
    (d) => (typeof d.reply === 'string' && d.reply.trim() ? d.reply.trim() : null),
    {
      signal: new AbortController().signal, // never cancelled: a late reply is kept for when it's reopened
      timeoutMs: TIMEOUT_MS,
      empty: 'No answer came back. Try again.',
      rateLimited: 'Too many questions at once — give it a minute.',
      generic: 'Couldn’t answer that right now. Try again in a moment.',
    }
  ).then((r) => {
    const now = getThread(s.key);
    if (!r || now.gen !== gen) return;
    putThread(
      s.key,
      r.ok
        ? { ...now, msgs: [...now.msgs, { id: ++msgSeq, role: 'assistant', text: r.value }], status: 'idle', error: undefined }
        : { ...now, status: 'error', error: r.error, retryable: r.retryable }
    );
  });
}

function useViewport() {
  const read = () => ({ vw: window.innerWidth, topSafe: topSafeNow() });
  const [v, setV] = useState(read);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() =>
        setV((p) => {
          const n = read();
          return n.vw === p.vw && n.topSafe === p.topSafe ? p : n;
        })
      );
    };
    // The top bar slides away in focus mode: follow it once it has.
    const bar = document.querySelector('[data-chrome="topbar"]');
    bar?.addEventListener('transitionend', update);
    const mo = new MutationObserver(() => setTimeout(update, 300));
    mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      bar?.removeEventListener('transitionend', update);
      mo.disconnect();
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update);
    };
  }, []);
  return v;
}

export default function ExplainChat({ session, onClose }: { session: ChatSession; onClose: () => void }) {
  const reduce = useReducedMotion();
  const { vw, topSafe } = useViewport();
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const [draft, setDraft] = useState(session.draft);
  const threadEl = useRef<HTMLDivElement>(null);
  const inputEl = useRef<HTMLTextAreaElement>(null);
  const pinned = useRef(true);
  const handled = useRef(0);
  const keyR = useRef(session.key);

  useEffect(() => {
    listeners.add(rerender);
    return () => {
      listeners.delete(rerender);
    };
  }, []);

  const thread = getThread(session.key);
  const base = answered(thread.msgs);
  const waiting = thread.status === 'waiting';
  const full = 1 + base.length + 1 > MAX_MESSAGES;
  const trimmed = draft.trim();
  const tooLong = trimmed.length > MAX_QUESTION;
  const canSend = !!trimmed && !waiting && !full && !tooLong;

  const send = useCallback(
    (q: string) => {
      const question = q.trim();
      const t = getThread(session.key);
      const prior = answered(t.msgs);
      if (!question || question.length > MAX_QUESTION || t.status === 'waiting' || 1 + prior.length + 1 > MAX_MESSAGES) return false;
      pinned.current = true;
      request(session, [...prior, { id: ++msgSeq, role: 'user', text: question }]);
      return true;
    },
    [session]
  );

  const retry = () => {
    const t = getThread(session.key);
    if (t.status === 'waiting' || !t.msgs.length || t.msgs[t.msgs.length - 1].role !== 'user') return;
    pinned.current = true;
    request(session, t.msgs);
  };

  const reset = () => {
    const t = getThread(session.key);
    putThread(session.key, { msgs: [], status: 'idle', gen: t.gen + 1 });
    pinned.current = true;
    inputEl.current?.focus({ preventScroll: true });
  };

  /* Opening, reopening or switching passages: take over the card's draft, send
     it if asked to, and put the caret in the composer. Guarded by id so a
     double-run effect never sends twice. */
  useEffect(() => {
    if (handled.current === session.id) return;
    handled.current = session.id;
    const switched = keyR.current !== session.key;
    keyR.current = session.key;
    if (switched) pinned.current = true;
    if (session.send && session.draft.trim() && send(session.draft)) setDraft('');
    else if (session.draft || switched) setDraft(session.draft);
    const el = inputEl.current;
    if (el) {
      el.focus({ preventScroll: true });
      const end = el.value.length;
      el.setSelectionRange(end, end);
    }
  }, [session, send]);

  /* Keep the newest message in view, unless the reader has scrolled up. A long
     reply is shown from its question down rather than from its last line. */
  const last = thread.msgs[thread.msgs.length - 1];
  useLayoutEffect(() => {
    const el = threadEl.current;
    if (!el || !pinned.current) return;
    let top = el.scrollHeight;
    if (thread.status !== 'waiting' && last?.role === 'assistant') {
      const q = el.querySelector<HTMLElement>(`[data-msg="${last.id}"]`)?.previousElementSibling as HTMLElement | null;
      if (q) top = Math.min(top, q.offsetTop - 14);
    }
    el.scrollTo({ top, behavior: reduce ? 'auto' : 'smooth' });
  }, [session.key, thread.msgs.length, thread.status, last?.id, last?.role, reduce]);

  const onThreadScroll = () => {
    const el = threadEl.current;
    if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < PIN_SLACK;
  };

  /* The composer grows with its text, up to five lines. */
  useLayoutEffect(() => {
    const el = inputEl.current;
    if (!el) return;
    el.style.height = 'auto';
    const max = LINE * MAX_ROWS;
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
  }, [draft, vw]);

  const submit = () => {
    if (canSend && send(draft)) setDraft('');
  };

  /* ---------------------------------------------------------------- layout */

  const sheet = vw < SHEET_BELOW;
  let style: CSSProperties;
  let motionProps: Record<string, unknown>;
  if (sheet) {
    style = {
      left: 0,
      right: 0,
      top: Math.max(56, topSafe),
      bottom: 0,
      borderRadius: '18px 18px 0 0',
      borderWidth: '1px 1px 0',
    };
    motionProps = reduce
      ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0.15 } }
      : {
          initial: { y: '100%' },
          animate: { y: 0 },
          exit: { y: '100%', transition: { type: 'tween', ease: [0.4, 0, 1, 1], duration: 0.22 } },
          transition: { type: 'spring', stiffness: 360, damping: 40 },
        };
  } else {
    style = {
      right: 0,
      top: topSafe,
      bottom: 0,
      width: vw >= WIDE ? 'min(420px, 100vw)' : 'min(420px, 92vw)',
      borderWidth: '0 0 0 1px',
    };
    motionProps = reduce
      ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0.15 } }
      : {
          initial: { x: '100%' },
          animate: { x: 0 },
          exit: { x: '100%', transition: { type: 'tween', ease: [0.4, 0, 1, 1], duration: 0.2 } },
          transition: { type: 'spring', stiffness: 380, damping: 40 },
        };
  }

  const counter = trimmed.length > MAX_QUESTION - 100;

  return (
    <motion.div
      {...{ [UI_ATTR]: '' }}
      data-explain-chat=""
      data-state={thread.status}
      data-layout={sheet ? 'sheet' : 'drawer'}
      role="dialog"
      aria-modal="false"
      aria-label="Ask about this passage"
      {...motionProps}
      className="fixed z-[80] flex flex-col overflow-hidden border text-left"
      style={{
        ...style,
        background: 'var(--panel)',
        borderColor: 'var(--border)',
        boxShadow: 'var(--shadow-lg)',
        fontFamily: 'var(--font-sans)',
        lineHeight: 1.5,
      }}
    >
      {sheet && (
        <div className="flex shrink-0 justify-center pt-2" aria-hidden="true">
          <span className="h-1 w-9 rounded-full" style={{ background: 'var(--border-strong)' }} />
        </div>
      )}

      {/* header */}
      <div
        className={`flex shrink-0 items-start gap-2 border-b px-4 pb-3 ${sheet ? 'pt-2' : 'pt-3.5'}`}
        style={{ borderColor: 'var(--border)' }}
      >
        <div className="min-w-0 flex-1">
          <div className="flex h-7 items-center gap-1.5 text-[13.5px] font-semibold" style={{ color: 'var(--text)' }}>
            <span className="flex" style={{ color: 'var(--accent)' }}>
              <Sparkle size={13} />
            </span>
            Ask about this
          </div>
          <PassageQuote text={session.text} style={{ margin: '4px 0 0', fontSize: 14 }} />
        </div>
        <div className="-mr-1.5 flex shrink-0 items-center gap-0.5">
          {thread.msgs.length > 0 && (
            <button
              type="button"
              onClick={reset}
              data-explain-chat-new=""
              title="Clear this conversation"
              className="h-7 rounded-lg px-2 text-[12px] font-semibold transition-colors hover:bg-[var(--bg-inset)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
              style={{ color: 'var(--text-dim)' }}
            >
              New chat
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            data-explain-chat-close=""
            aria-label="Close chat"
            title="Close (Esc)"
            className="grid h-7 w-7 place-items-center rounded-lg transition-colors hover:bg-[var(--bg-inset)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
            style={{ color: 'var(--text-dim)' }}
          >
            <IconX size={13} />
          </button>
        </div>
      </div>

      {/* thread */}
      <div
        ref={threadEl}
        onScroll={onThreadScroll}
        aria-live="polite"
        aria-busy={waiting}
        data-explain-thread=""
        className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-5 pt-4"
        style={{
          fontSize: 14.5,
          lineHeight: 1.65,
          color: 'var(--text-soft)',
          overflowWrap: 'anywhere',
          // Text scrolling up fades out under the header instead of being cut.
          maskImage: 'linear-gradient(to bottom, transparent 0, #000 14px)',
          WebkitMaskImage: 'linear-gradient(to bottom, transparent 0, #000 14px)',
        }}
      >
        <div data-role="assistant" className="explain-msg">
          <LightMarkdown text={session.explanation} />
        </div>

        {thread.msgs.length === 0 && thread.status === 'idle' && (
          <div className="mt-5 flex flex-wrap gap-1.5" data-explain-suggestions="">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                disabled={full}
                onClick={() => send(s)}
                className="rounded-full border px-2.5 py-1 text-[12.5px] leading-snug transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-soft)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                style={{ borderColor: 'var(--border)', color: 'var(--text-soft)' }}
              >
                {s}
              </button>
            ))}
          </div>
        )}

        {thread.msgs.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} data-msg={m.id} data-role="user" className="mt-5 flex justify-end">
              <div
                className="max-w-[85%] rounded-2xl rounded-br-md px-3 py-[7px] text-[14px] leading-[1.5]"
                style={{
                  background: 'color-mix(in srgb, var(--accent) 14%, var(--panel))',
                  color: 'var(--text)',
                  whiteSpace: 'pre-wrap',
                }}
              >
                {m.text}
              </div>
            </div>
          ) : (
            <div key={m.id} data-msg={m.id} data-role="assistant" className="explain-msg mt-4">
              <LightMarkdown text={m.text} />
            </div>
          )
        )}

        {waiting && (
          <div className="mt-4 flex h-6 items-center gap-[5px]" data-explain-typing="">
            <span className="sr-only">Thinking…</span>
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                aria-hidden="true"
                className="explain-dot h-[6px] w-[6px] rounded-full"
                style={{ background: 'var(--text-dim)', animationDelay: `${i * 0.16}s` }}
              />
            ))}
          </div>
        )}

        {thread.status === 'error' && (
          <p
            role="status"
            data-explain-chat-error=""
            className="m-0 mt-3 text-[13px] leading-snug"
            style={{ color: 'var(--text-dim)' }}
          >
            {thread.error}{' '}
            {thread.retryable ? (
              <button
                type="button"
                onClick={retry}
                className="font-semibold underline-offset-2 hover:underline"
                style={{ color: 'var(--accent-text)' }}
              >
                Try again
              </button>
            ) : (
              <button
                type="button"
                onClick={reset}
                className="font-semibold underline-offset-2 hover:underline"
                style={{ color: 'var(--accent-text)' }}
              >
                New chat
              </button>
            )}
          </p>
        )}

        {full && thread.status !== 'error' && (
          <p className="m-0 mt-5 text-center text-[12.5px]" style={{ color: 'var(--text-dim)' }}>
            That’s as long as one chat goes.{' '}
            <button
              type="button"
              onClick={reset}
              className="font-semibold underline-offset-2 hover:underline"
              style={{ color: 'var(--accent-text)' }}
            >
              Start a new one
            </button>
          </p>
        )}
      </div>

      {/* composer */}
      <div
        className="shrink-0 px-3 pt-2.5"
        style={{ paddingBottom: sheet ? 'max(10px, env(safe-area-inset-bottom))' : 10 }}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="explain-composer flex items-end gap-2 rounded-[14px] border py-[5px] pl-3 pr-[5px]"
          style={{ borderColor: 'var(--border-strong)', background: 'var(--bg)' }}
        >
          <textarea
            ref={inputEl}
            data-explain-chat-input=""
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={full ? 'Start a new chat to keep asking' : 'Ask a follow-up…'}
            aria-label="Ask a follow-up question"
            disabled={full}
            className="min-w-0 flex-1 resize-none bg-transparent py-[4px] text-[14.5px] outline-none placeholder:text-[var(--text-dim)]"
            style={{ lineHeight: `${LINE}px`, color: 'var(--text)', maxHeight: LINE * MAX_ROWS + 8 }}
          />
          <button
            type="submit"
            data-explain-chat-send=""
            disabled={!canSend}
            aria-label="Send"
            className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
            style={
              canSend
                ? { background: 'var(--accent)', color: 'var(--bg)' }
                : { background: 'var(--bg-inset)', color: 'var(--text-dim)', cursor: 'default' }
            }
          >
            <SendArrow size={14} />
          </button>
        </form>
        <div
          className="flex items-center justify-between gap-3 px-1 pt-1.5 text-[11px]"
          style={{ color: 'var(--text-dim)' }}
        >
          <span>Gemini · can be imprecise</span>
          {counter ? (
            <span style={{ color: tooLong ? 'var(--accent-text)' : 'var(--text-dim)' }} aria-live="polite">
              {tooLong ? 'Too long · ' : ''}
              {trimmed.length}/{MAX_QUESTION}
            </span>
          ) : (
            !sheet && <span className="hidden lg:inline">Shift+Enter for a new line</span>
          )}
        </div>
      </div>
    </motion.div>
  );
}
