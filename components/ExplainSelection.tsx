'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { usePathname } from 'next/navigation';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { IconX } from './Icons';
import ExplainChat, { type ChatSession } from './ExplainChat';
import {
  LightMarkdown,
  PassageQuote,
  SendArrow,
  Sparkle,
  UI_ATTR,
  elOf,
  plain,
  postExplain,
  setHighlight,
  topSafeNow,
} from './explain-ui';

/* Select a word or a passage in a lesson and ask what it means, without leaving
   the page — the Kindle "look it up" gesture.

   The design goal is that it never gets in the way of reading:
   - nothing appears until a selection has settled, and only inside the prose;
   - the affordance is one small pill under the selection (the OS copy menu
     lives above it on phones), rendered in a portal so the page never shifts;
   - the explanation opens beside the text, or as a bottom sheet on a phone, and
     goes away with Esc, a click elsewhere, or the close button.

   The lesson body opts in with `data-explain-root`. Everything here is driven by
   document-level listeners plus refs, so the handlers are bound once and
   removed on unmount. */

const MAX_CHARS = 600; // the server's limit
const MIN_NON_SPACE = 2;
const CONTEXT_MAX = 1500;
const TIMEOUT_MS = 25_000;
const SETTLE_MS = 200; // selectionchange debounce
const POINTER_SETTLE_MS = 90; // after a mouse-up the selection is already final
const PILL_H = 32;
const GAP = 10;
const EDGE = 12;
const CARD_MAX_W = 380;
const CARD_EST_H = 276; // used only to choose a side before the card has rendered
const SHEET_BELOW = 640;

const BLOCKS = 'p, li, td, th, blockquote, figcaption, dd, dt, pre, summary, h1, h2, h3, h4, h5, h6';
const EXCLUDED = `input, textarea, select, [contenteditable=""], [contenteditable="true"], [data-no-explain], [${UI_ATTR}]`;

type Kind = 'word' | 'passage';
type Rect = { top: number; bottom: number; left: number; right: number };

type Picked = {
  range: Range;
  text: string;
  context: string;
  section: string;
  tooLong: boolean;
  key: string;
};

type Card = {
  open: number; // identity of this opening, for animation and focus
  req: number; // bumps on retry
  picked: Picked;
  side: 'below' | 'above';
  status: 'loading' | 'done' | 'error';
  kind: Kind;
  explanation?: string;
  error?: string;
  retryable?: boolean;
  clearedNative: boolean;
  returnFocus: HTMLElement | null;
};

type View = { vw: number; vh: number; topSafe: number; a: Rect | null };

type Result =
  | { ok: true; explanation: string; kind: Kind }
  | { ok: false; error: string; retryable: boolean };

/* Session cache: re-explaining the same selection is instant and free. The
   follow-up chat keys its conversations the same way. */
const cache = new Map<string, { explanation: string; kind: Kind }>();
const cacheKey = (p: Pick<Picked, 'text' | 'context'>) => `${p.text}␞${p.context}`;

/* ---------------------------------------------------------------- helpers */

const normalize = (s: string) => s.replace(/\s+/g, ' ').trim();
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
const guessKind = (text: string): Kind => (!/\s/.test(text) && text.length <= 40 ? 'word' : 'passage');

function headingText(h: Element) {
  const c = h.cloneNode(true) as Element;
  c.querySelectorAll('.anchor').forEach((a) => a.remove());
  return normalize(c.textContent ?? '');
}

/** The nearest h2/h3 at or before the start of the selection. */
function sectionFor(range: Range, root: Element) {
  let found = '';
  for (const h of Array.from(root.querySelectorAll('h2, h3'))) {
    if (h.contains(range.startContainer)) return headingText(h).slice(0, 200);
    if (h.compareDocumentPosition(range.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING) found = headingText(h);
    else break;
  }
  return found.slice(0, 200);
}

/** Up to `max` characters of `full`, centred on where the selection sits in it. */
function windowAround(full: string, sel: string, max: number) {
  if (full.length <= max) return full;
  const at = Math.max(0, full.indexOf(sel.slice(0, 80)));
  const mid = at + Math.min(sel.length, max) / 2;
  const start = clamp(Math.round(mid - max / 2), 0, full.length - max);
  let out = full.slice(start, start + max);
  if (start > 0) out = '…' + out.slice(out.indexOf(' ') + 1);
  if (start + max < full.length) out = out.slice(0, out.lastIndexOf(' ')) + '…';
  return out.slice(0, max);
}

/** The enclosing block's text; for a selection spanning blocks, the prose around it. */
function contextFor(range: Range, root: Element, text: string) {
  const common = elOf(range.commonAncestorContainer);
  let host: Element | null = common?.closest(BLOCKS) ?? null;
  if (host && !root.contains(host)) host = null;
  if (!host) {
    // A triple-click ends the range at the start of the next block, so the
    // common ancestor is the prose itself — the start block is the real one.
    const start = elOf(range.startContainer)?.closest(BLOCKS);
    if (start && root.contains(start) && normalize(start.textContent ?? '').includes(text.slice(0, 120))) host = start;
  }
  if (!host) host = common && root.contains(common) ? common : root;
  return windowAround(normalize(host.textContent ?? ''), text, CONTEXT_MAX);
}

/** Where the selection is on screen. A very tall selection anchors to its last
    visible line — that's where the reader's eye finished. */
function anchorOf(range: Range): Rect | null {
  let rects: DOMRect[];
  try {
    rects = Array.from(range.getClientRects()).filter((r) => r.width > 1 && r.height > 1);
  } catch {
    return null;
  }
  if (!rects.length) return null;
  const u = rects.reduce(
    (acc, r) => ({
      top: Math.min(acc.top, r.top),
      bottom: Math.max(acc.bottom, r.bottom),
      left: Math.min(acc.left, r.left),
      right: Math.max(acc.right, r.right),
    }),
    { top: Infinity, bottom: -Infinity, left: Infinity, right: -Infinity }
  );
  const vh = window.innerHeight;
  if (u.bottom - u.top <= vh * 0.4) return u;
  const visible = rects.filter((r) => r.bottom > 0 && r.top < vh);
  const last = (visible.length ? visible : rects)[(visible.length ? visible : rects).length - 1];
  return { top: last.top, bottom: last.bottom, left: last.left, right: last.right };
}

/* LinkPreview and the header menus close on an Escape keydown at the document.
   A non-bubbling synthetic one reaches exactly those listeners and none of the
   window-level shortcuts (so focus mode is left alone). */
function closeOtherPopovers() {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
}

async function requestExplanation(p: Picked, topic: string, signal: AbortSignal): Promise<Result | null> {
  const r = await postExplain(
    {
      text: p.text,
      context: p.context || undefined,
      topic: topic || undefined,
      section: p.section || undefined,
    },
    (d) =>
      typeof d.explanation === 'string' && d.explanation.trim()
        ? { explanation: d.explanation.trim(), kind: (d.kind === 'word' ? 'word' : 'passage') as Kind }
        : null,
    {
      signal,
      timeoutMs: TIMEOUT_MS,
      empty: 'No explanation came back. Try again.',
      rateLimited: 'Too many explanations at once — give it a minute.',
      generic: 'Couldn’t explain that right now. Try again in a moment.',
    }
  );
  if (!r) return null; // the card was closed; nobody is waiting
  if (!r.ok) return { ok: false, error: r.error, retryable: r.retryable };
  cache.set(cacheKey(p), r.value);
  return { ok: true, ...r.value };
}

/* Keep a passage where it is on screen while the layout around it changes
   for a moment (the lesson sliding over for the chat). Measures now, then
   scrolls by however far the passage drifts on each frame. */
function holdInPlace(range: Range | null, ms = 480): () => void {
  if (!range || !window.matchMedia('(min-width: 900px)').matches) return () => {};
  const start = range.getBoundingClientRect();
  if (!start.height || start.bottom < 0 || start.top > window.innerHeight) return () => {};
  const end = performance.now() + ms;
  let raf = 0;
  const tick = () => {
    const d = range.getBoundingClientRect().top - start.top;
    if (Math.abs(d) >= 1) window.scrollBy({ top: d, behavior: 'instant' });
    if (performance.now() < end) raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}

/* ---------------------------------------------------------------- component */

export default function ExplainSelection({ topic }: { topic: string }) {
  const pathname = usePathname();
  const reduce = useReducedMotion();
  const [mounted, setMounted] = useState(false);
  const [picked, setPickedState] = useState<Picked | null>(null);
  const [card, setCardState] = useState<Card | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [copied, setCopied] = useState<'' | 'ok' | 'fail'>('');
  const [ask, setAsk] = useState(''); // the card's follow-up field
  const [chat, setChatState] = useState<ChatSession | null>(null);

  // Synchronous mirrors: listeners bound once read the latest values from here.
  const pickedR = useRef<Picked | null>(null);
  const cardR = useRef<Card | null>(null);
  const dismissedR = useRef<string | null>(null);
  const pressedAt = useRef(0);
  const seq = useRef(0);
  const cardEl = useRef<HTMLDivElement>(null);
  // The open chat, with the passage it highlights and where focus goes back to.
  const chatR = useRef<{ session: ChatSession; range: Range; returnFocus: HTMLElement | null } | null>(null);
  const topicR = useRef(topic);
  topicR.current = topic;

  const setPicked = useCallback((p: Picked | null) => {
    pickedR.current = p;
    setPickedState(p);
  }, []);
  const setCard = useCallback((c: Card | null | ((prev: Card | null) => Card | null)) => {
    const next = typeof c === 'function' ? c(cardR.current) : c;
    cardR.current = next;
    setCardState(next);
  }, []);

  const relayout = useCallback(() => {
    const range = cardR.current?.picked.range ?? pickedR.current?.range;
    setView({
      vw: window.innerWidth,
      vh: window.innerHeight,
      topSafe: topSafeNow(),
      a: range ? anchorOf(range) : null,
    });
  }, []);

  const close = useCallback(
    (reason: 'esc' | 'button' | 'outside' | 'scroll' | 'route') => {
      const c = cardR.current;
      if (!c) return;
      setCard(null);
      setCopied('');
      // With the chat open, its passage stays marked.
      setHighlight(chatR.current?.range ?? null);
      const deliberate = reason === 'esc' || reason === 'button';
      // On a desktop, closing the card hands the selection back (so it can be
      // copied) without bringing the pill back for it. On touch, restoring it
      // would only summon the OS callout again.
      if (deliberate && c.clearedNative && !chatR.current && window.matchMedia('(hover: hover)').matches) {
        try {
          if (c.picked.range.startContainer.isConnected) {
            dismissedR.current = c.picked.key;
            const sel = window.getSelection();
            sel?.removeAllRanges();
            sel?.addRange(c.picked.range);
          }
        } catch {}
      }
      const f = c.returnFocus;
      if (deliberate && f && f.isConnected && f !== document.body) f.focus({ preventScroll: true });
    },
    [setCard]
  );

  const open = useCallback(() => {
    const p = pickedR.current;
    if (!p || p.tooLong || cardR.current) return;
    closeOtherPopovers();
    const vh = window.innerHeight;
    const a = anchorOf(p.range);
    const below = a ? vh - a.bottom - GAP - EDGE : 0;
    const above = a ? a.top - GAP - EDGE : 0;
    const range = p.range.cloneRange();
    const highlighted = setHighlight(range);
    if (highlighted) window.getSelection()?.removeAllRanges();
    const hit = cache.get(cacheKey(p));
    const active = document.activeElement;
    setPicked(null);
    setCopied('');
    setAsk('');
    setCard({
      open: ++seq.current,
      req: 0,
      picked: { ...p, range },
      side: below >= CARD_EST_H || below >= above ? 'below' : 'above',
      status: hit ? 'done' : 'loading',
      kind: hit?.kind ?? guessKind(p.text),
      explanation: hit?.explanation,
      clearedNative: highlighted,
      returnFocus: active instanceof HTMLElement ? active : null,
    });
    relayout();
  }, [relayout, setCard, setPicked]);

  /* The card's follow-up field hands over to the side chat: the card closes,
     its passage stays highlighted, and the chat takes the conversation that
     belongs to this selection (a new one, or the one left earlier). */
  const openChat = useCallback(
    (draft: string, send: boolean) => {
      const c = cardR.current;
      if (!c || c.status !== 'done' || !c.explanation) return;
      const prev = chatR.current;
      const session: ChatSession = {
        id: ++seq.current,
        key: cacheKey(c.picked),
        text: c.picked.text,
        context: c.picked.context,
        section: c.picked.section,
        topic: topicR.current,
        explanation: c.explanation,
        draft,
        send,
      };
      chatR.current = { session, range: c.picked.range, returnFocus: prev?.returnFocus ?? c.returnFocus };
      setCard(null);
      setCopied('');
      setAsk('');
      setHighlight(c.picked.range);
      setChatState(session);
    },
    [setCard]
  );

  const closeChat = useCallback((reason: 'esc' | 'button' | 'route') => {
    const ch = chatR.current;
    if (!ch) return;
    chatR.current = null;
    setChatState(null);
    if (!cardR.current) setHighlight(null);
    const f = ch.returnFocus;
    const inChat = !!document.activeElement?.closest('[data-explain-chat]');
    if (reason !== 'route' && inChat) {
      if (f && f.isConnected && f !== document.body) f.focus({ preventScroll: true });
      else (document.activeElement as HTMLElement | null)?.blur();
    }
  }, []);

  /* The open chat pushes the lesson left (globals.css keys off this
     attribute). As the lines rewrap, hold the passage at the same height on
     screen so the reader doesn't lose their place, both ways. */
  const chatOpen = !!chat;
  useEffect(() => {
    if (!chatOpen) return;
    const html = document.documentElement;
    const range = chatR.current?.range ?? null;
    let stop = holdInPlace(range);
    html.setAttribute('data-explain-chat-open', '');
    return () => {
      stop();
      stop = holdInPlace(range);
      html.removeAttribute('data-explain-chat-open');
    };
  }, [chatOpen]);

  const openR = useRef(open);
  openR.current = open;
  const closeR = useRef(close);
  closeR.current = close;
  const closeChatR = useRef(closeChat);
  closeChatR.current = closeChat;

  useEffect(() => setMounted(true), []);

  /* Selection tracking, keys and outside clicks — bound once. */
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let dragging = false;
    const inUi = (t: EventTarget | null) => !!(t instanceof Node && elOf(t)?.closest(`[${UI_ATTR}]`));

    const hide = () => {
      if (pickedR.current) setPicked(null);
    };

    const evaluate = () => {
      if (cardR.current || dragging) return;
      const sel = window.getSelection();
      const root = document.querySelector('[data-explain-root]');
      if (!sel || !root || sel.isCollapsed || !sel.rangeCount) {
        // Tapping the pill on a phone can clear the selection before the click
        // lands; the range captured on pointerdown is what we explain.
        if (pickedR.current && Date.now() - pressedAt.current < 800) return;
        dismissedR.current = null;
        return hide();
      }
      const range = sel.getRangeAt(0);
      const s = elOf(range.startContainer);
      const e = elOf(range.endContainer);
      if (!s || !e || !root.contains(s) || !root.contains(e) || s.closest(EXCLUDED) || e.closest(EXCLUDED)) return hide();
      const text = normalize(sel.toString());
      if (text.replace(/\s/g, '').length < MIN_NON_SPACE) return hide();
      const key = `${text}␞${range.startOffset}:${range.endOffset}`;
      if (dismissedR.current === key) return hide();
      dismissedR.current = null;
      if (pickedR.current?.key === key) return; // unchanged; keep the pill steady
      const tooLong = text.length > MAX_CHARS;
      setPicked({
        range: range.cloneRange(),
        text,
        tooLong,
        key,
        context: tooLong ? '' : contextFor(range, root, text),
        section: tooLong ? '' : sectionFor(range, root),
      });
      relayout();
    };

    const schedule = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(evaluate, ms);
    };

    const onSelection = () => {
      if (!cardR.current) schedule(SETTLE_MS);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (inUi(e.target)) return;
      // Touch drags are scrolls, and touch selections are made with handles the
      // page never sees — only a mouse or pen drag means "selection in progress".
      if (e.pointerType !== 'touch' && e.button === 0) {
        dragging = true;
        hide();
      }
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      if (!inUi(e.target)) schedule(POINTER_SETTLE_MS);
    };

    // mousedown, not pointerdown: on touch screens it only fires for a tap, so
    // scrolling the page under an open sheet doesn't dismiss it. A click in the
    // side chat counts as outside the card; nothing outside closes the chat.
    const onMouseDown = (e: MouseEvent) => {
      if (!cardR.current) return;
      const el = e.target instanceof Node ? elOf(e.target) : null;
      if (!el?.closest('[data-explain-card], [data-explain-pill]')) closeR.current('outside');
    };

    const onKey = (e: KeyboardEvent) => {
      if (!e.isTrusted) return;
      if (e.key === 'Escape') {
        // Capture phase, so Esc closes this before it can exit focus mode.
        const inChat = !!(e.target instanceof Node && elOf(e.target)?.closest('[data-explain-chat]'));
        if (chatR.current && inChat) {
          e.preventDefault();
          e.stopPropagation();
          closeChatR.current('esc');
        } else if (cardR.current) {
          e.preventDefault();
          e.stopPropagation();
          closeR.current('esc');
        } else if (pickedR.current) {
          e.stopPropagation();
          dismissedR.current = pickedR.current.key;
          hide();
        } else if (chatR.current) {
          e.preventDefault();
          e.stopPropagation();
          closeChatR.current('esc');
        }
        return;
      }
      if (e.key !== 'x' && e.key !== 'X') return;
      const el = e.target as HTMLElement | null;
      const typing = !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
      if (typing || e.metaKey || e.ctrlKey || e.altKey || cardR.current) return;
      const p = pickedR.current;
      if (!p || p.tooLong) return;
      e.preventDefault();
      e.stopPropagation();
      openR.current();
    };

    document.addEventListener('selectionchange', onSelection);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointerup', onPointerUp, true);
    document.addEventListener('pointercancel', onPointerUp, true);
    document.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('selectionchange', onSelection);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('pointerup', onPointerUp, true);
      document.removeEventListener('pointercancel', onPointerUp, true);
      document.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [relayout, setPicked]);

  /* Follow the selection while it scrolls — including inside scrolled code
     blocks and tables, hence capture. */
  useEffect(() => {
    let frame = 0;
    const onMove = () => {
      if (!pickedR.current && !cardR.current) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const c = cardR.current;
        if (c && window.innerWidth >= SHEET_BELOW) {
          // A popover with nothing left to point at is just clutter.
          const a = anchorOf(c.picked.range);
          if (!a || a.bottom < 0 || a.top > window.innerHeight) return closeR.current('scroll');
        }
        relayout();
      });
    };
    window.addEventListener('scroll', onMove, { capture: true, passive: true });
    window.addEventListener('resize', onMove);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onMove, { capture: true });
      window.removeEventListener('resize', onMove);
    };
  }, [relayout]);

  /* Leaving the page closes everything. */
  useEffect(() => {
    closeR.current('route');
    closeChatR.current('route');
    setPicked(null);
  }, [pathname, setPicked]);

  useEffect(
    () => () => {
      setHighlight(null);
    },
    []
  );

  /* Fetch. Closing the card (or retrying) aborts the request in flight. */
  const loadingReq = card?.status === 'loading' ? `${card.open}:${card.req}` : null;
  useEffect(() => {
    const c = cardR.current;
    if (!loadingReq || !c) return;
    const ctl = new AbortController();
    void requestExplanation(c.picked, topicR.current, ctl.signal).then((r) => {
      if (!r || ctl.signal.aborted) return;
      setCard((cur) =>
        cur && cur.open === c.open && cur.req === c.req
          ? r.ok
            ? { ...cur, status: 'done', explanation: r.explanation, kind: r.kind }
            : { ...cur, status: 'error', error: r.error, retryable: r.retryable }
          : cur
      );
    });
    return () => ctl.abort();
  }, [loadingReq, setCard]);

  /* Focus moves into the card when it opens. */
  const openId = card?.open;
  useEffect(() => {
    if (!openId) return;
    cardEl.current?.focus({ preventScroll: true });
    // A phone sheet covers the lower half; lift the passage above it.
    const c = cardR.current;
    if (c && window.innerWidth < SHEET_BELOW) {
      const a = anchorOf(c.picked.range);
      const limit = window.innerHeight * 0.5 - 24;
      if (a && a.bottom > limit) {
        window.scrollBy({ top: a.bottom - limit, behavior: reduce ? 'auto' : 'smooth' });
      }
    }
  }, [openId, reduce]);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(''), 1600);
    return () => clearTimeout(t);
  }, [copied]);

  const copy = async () => {
    const c = cardR.current;
    if (!c?.explanation) return;
    try {
      await navigator.clipboard.writeText(plain(c.explanation));
      setCopied('ok');
    } catch {
      setCopied('fail');
    }
  };

  const retry = () =>
    setCard((cur) => (cur ? { ...cur, req: cur.req + 1, status: 'loading', error: undefined } : cur));

  if (!mounted) return null;

  /* ------------------------------------------------------------ pill layout */

  let pill: ReactNode = null;
  if (picked && !card && view?.a) {
    const { vw, vh, topSafe, a } = view;
    const visible = a.bottom > topSafe && a.top < vh;
    if (visible) {
      const w = picked.tooLong ? 196 : 100; // estimate; only used to keep it off the edges
      const cx = clamp((a.left + a.right) / 2, EDGE + w / 2, vw - EDGE - w / 2);
      let top = a.bottom + GAP;
      let above = false;
      if (top + PILL_H > vh - EDGE) {
        const up = a.top - GAP - PILL_H;
        if (up >= topSafe + 4) {
          top = up;
          above = true;
        } else top = clamp(top, topSafe + 4, vh - EDGE - PILL_H);
      }
      pill = (
        <div
          key="pill"
          {...{ [UI_ATTR]: '' }}
          className="pointer-events-none fixed z-[85]"
          style={{ left: cx, top, transform: 'translateX(-50%)' }}
        >
          <motion.button
            type="button"
            data-explain-pill=""
            aria-label={picked.tooLong ? 'Explain selection: select a shorter passage' : 'Explain selection'}
            aria-disabled={picked.tooLong || undefined}
            title={picked.tooLong ? 'Select a shorter passage' : 'Explain (X)'}
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.9, y: above ? 3 : -3 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.95 }}
            transition={reduce ? { duration: 0.12 } : { type: 'spring', stiffness: 520, damping: 32 }}
            onPointerDown={(e) => {
              // Keep the selection, and remember it in case the tap clears it.
              e.preventDefault();
              pressedAt.current = Date.now();
              const sel = window.getSelection();
              const p = pickedR.current;
              if (p && sel && sel.rangeCount && !sel.isCollapsed) {
                const r = sel.getRangeAt(0);
                if (normalize(sel.toString()) === p.text) pickedR.current = { ...p, range: r.cloneRange() };
              }
            }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => open()}
            className={`pointer-events-auto flex select-none items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-[12.5px] font-semibold outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] ${
              picked.tooLong ? 'cursor-default bg-[var(--panel)]' : 'bg-[var(--panel)] hover:bg-[var(--bg-soft)]'
            }`}
            style={{
              height: PILL_H,
              borderColor: 'var(--border-strong)',
              color: picked.tooLong ? 'var(--text-dim)' : 'var(--text)',
              boxShadow: 'var(--shadow-lg)',
              WebkitTapHighlightColor: 'transparent',
              touchAction: 'manipulation',
            }}
          >
            <span style={{ color: picked.tooLong ? 'var(--text-dim)' : 'var(--accent)' }} className="flex">
              <Sparkle size={13} />
            </span>
            {picked.tooLong ? 'Select a shorter passage' : 'Explain'}
          </motion.button>
        </div>
      );
    }
  }

  /* ------------------------------------------------------------ card layout */

  let panel: ReactNode = null;
  if (card && view) {
    const { vw, vh, a } = view;
    const sheet = vw < SHEET_BELOW;
    const label = card.kind === 'word' ? 'Meaning' : 'Explain';

    let style: CSSProperties;
    let motionProps: Record<string, unknown>;
    if (sheet) {
      style = {
        left: EDGE,
        right: EDGE,
        bottom: 0,
        maxHeight: '50vh',
        paddingBottom: 'env(safe-area-inset-bottom)',
        borderBottomWidth: 0,
        borderRadius: '18px 18px 0 0',
      };
      motionProps = reduce
        ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0.15 } }
        : {
            initial: { y: '100%' },
            animate: { y: 0 },
            exit: { y: '100%' },
            transition: { type: 'spring', stiffness: 380, damping: 38 },
          };
    } else {
      const w = Math.min(CARD_MAX_W, vw - EDGE * 2);
      const cx = a ? (a.left + a.right) / 2 : vw / 2;
      const left = clamp(cx - w / 2, EDGE, vw - EDGE - w);
      if (card.side === 'below') {
        const top = a ? a.bottom + GAP : EDGE;
        style = { left, top, width: w, maxHeight: Math.max(150, vh - top - EDGE), transformOrigin: 'top center' };
      } else {
        const bottomEdge = a ? a.top - GAP : vh - EDGE;
        style = {
          left,
          bottom: vh - bottomEdge,
          width: w,
          maxHeight: Math.max(150, bottomEdge - EDGE),
          transformOrigin: 'bottom center',
        };
      }
      style.borderRadius = 16;
      const dy = card.side === 'below' ? -4 : 4;
      motionProps = reduce
        ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0.12 } }
        : {
            initial: { opacity: 0, y: dy, scale: 0.98 },
            animate: { opacity: 1, y: 0, scale: 1 },
            exit: { opacity: 0, y: dy / 2, scale: 0.99, transition: { duration: 0.12 } },
            transition: { type: 'spring', stiffness: 460, damping: 34 },
          };
    }

    panel = (
      <motion.div
        key={`card-${card.open}`}
        ref={cardEl}
        {...{ [UI_ATTR]: '' }}
        data-explain-card=""
        data-state={card.status}
        data-kind={card.kind}
        data-layout={sheet ? 'sheet' : 'popover'}
        role="dialog"
        aria-label="Explanation"
        tabIndex={-1}
        {...motionProps}
        className="fixed z-[85] flex flex-col overflow-hidden border text-left outline-none"
        style={{
          ...style,
          background: 'var(--panel)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-lg)',
          fontFamily: 'var(--font-sans)',
          lineHeight: 1.5,
        }}
      >
        {sheet && (
          <div className="flex justify-center pt-2" aria-hidden="true">
            <span className="h-1 w-9 rounded-full" style={{ background: 'var(--border-strong)' }} />
          </div>
        )}

        {/* header */}
        <div className={`flex shrink-0 items-start gap-2 px-4 pb-2.5 ${sheet ? 'pt-2' : 'pt-3.5'}`}>
          <div className="min-w-0 flex-1">
            <div
              className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em]"
              style={{ color: 'var(--text-dim)' }}
            >
              <span className="flex" style={{ color: 'var(--accent)' }}>
                <Sparkle size={12} />
              </span>
              {label}
            </div>
            <PassageQuote text={card.picked.text} />
          </div>
          <button
            type="button"
            onClick={() => close('button')}
            aria-label="Close explanation"
            className="-mr-1.5 -mt-1 grid h-7 w-7 shrink-0 place-items-center rounded-lg transition-colors hover:bg-[var(--bg-inset)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
            style={{ color: 'var(--text-dim)' }}
          >
            <IconX size={13} />
          </button>
        </div>

        {/* body */}
        <div
          aria-live="polite"
          aria-busy={card.status === 'loading'}
          data-explain-body=""
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-3.5"
          style={{ fontSize: 14.5, lineHeight: 1.6, color: 'var(--text-soft)', overflowWrap: 'anywhere' }}
        >
          {card.status === 'loading' && (
            <div className="grid gap-[9px] pt-1.5">
              <span className="sr-only">Loading explanation…</span>
              {['100%', '93%', '62%'].map((w) => (
                <span
                  key={w}
                  aria-hidden="true"
                  className="explain-shimmer block h-[9px] rounded-full"
                  style={{ width: w }}
                />
              ))}
            </div>
          )}
          {card.status === 'done' && card.explanation && <LightMarkdown text={card.explanation} />}
          {card.status === 'error' && (
            <p role="status" data-explain-error="" className="m-0 text-[13.5px]" style={{ color: 'var(--text-soft)' }}>
              {card.error}
            </p>
          )}
        </div>

        {/* follow-up: one quiet field that hands over to the side chat */}
        {card.status === 'done' && card.explanation && (
          <form
            className="shrink-0 px-3 pb-3"
            onSubmit={(e) => {
              e.preventDefault();
              openChat(ask, !!ask.trim());
            }}
          >
            <div
              className="explain-ask flex h-9 items-center gap-1 rounded-full border pl-3.5 pr-1 transition-colors"
              style={{ borderColor: 'var(--border)', background: 'var(--bg-soft)' }}
            >
              <input
                data-explain-ask=""
                type="text"
                value={ask}
                maxLength={1000}
                onChange={(e) => setAsk(e.target.value)}
                // A click (or tap) goes straight to the chat; a keyboard user
                // can type here first and press Enter.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => openChat(ask, false)}
                placeholder="Ask a follow-up…"
                aria-label="Ask a follow-up question"
                autoComplete="off"
                className="h-full min-w-0 flex-1 cursor-text bg-transparent text-[13.5px] outline-none placeholder:text-[var(--text-dim)]"
                style={{ color: 'var(--text)' }}
              />
              <button
                type="submit"
                data-explain-ask-send=""
                aria-label="Ask"
                className="grid h-7 w-7 shrink-0 place-items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                style={
                  ask.trim()
                    ? { background: 'var(--accent)', color: 'var(--bg)' }
                    : { color: 'var(--text-dim)' }
                }
              >
                <SendArrow size={13} />
              </button>
            </div>
          </form>
        )}

        {/* footer */}
        <div
          className="flex shrink-0 items-center justify-between gap-3 border-t px-4 py-2 text-[11px]"
          style={{ borderColor: 'var(--border)', color: 'var(--text-dim)' }}
        >
          <span>Gemini · can be imprecise</span>
          {card.status === 'done' && (
            <button
              type="button"
              onClick={copy}
              className="rounded-md px-1.5 py-0.5 font-semibold transition-colors hover:text-[var(--text)]"
              style={{ color: copied === 'ok' ? 'var(--accent-text)' : 'var(--text-dim)' }}
            >
              {copied === 'ok' ? 'Copied' : copied === 'fail' ? 'Couldn’t copy' : 'Copy'}
            </button>
          )}
          {card.status === 'error' && card.retryable && (
            <button
              type="button"
              onClick={retry}
              className="rounded-md px-1.5 py-0.5 font-semibold transition-colors hover:text-[var(--text)]"
              style={{ color: 'var(--accent-text)' }}
            >
              Try again
            </button>
          )}
        </div>
      </motion.div>
    );
  }

  return createPortal(
    <>
      <AnimatePresence>{pill}</AnimatePresence>
      <AnimatePresence>{panel}</AnimatePresence>
      <AnimatePresence>
        {chat && <ExplainChat key="explain-chat" session={chat} onClose={() => closeChat('button')} />}
      </AnimatePresence>
    </>,
    document.body
  );
}
