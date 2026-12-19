/* The text highlighter — Apple Pencil first.

   With the highlighter on, a Pencil swipe over the article text highlights
   those words (snapped to whole words). Swipes that miss the text do nothing;
   the page scrolls as usual. A finger selection can be highlighted too.

   The app takes over a touch only when the Pencil lands on text with the
   highlighter on. Everywhere else the page is plain Safari scrolling — an
   earlier version intercepted touches page-wide, and that is what froze it.

   Highlights are saved as the words themselves (quote + context) and are
   re-found in four steps after a topic edit: exact → moved → close match →
   "needs a new home" tray.

   Text positions come from one walk over the article's text nodes that skips
   everything injected here ([data-atlas-ui]), so markers never shift
   highlight offsets.

   Scribble boxes were removed; their records (kinds "card" and "stroke") are
   left untouched in the store and still go out in exports, they just aren't
   shown. */

(function () {
  'use strict';

  const Atlas = window.Atlas;
  const Store = window.AtlasStore;
  if (!Atlas || !Store) return;

  const esc = Atlas.esc;
  const icon = Atlas.icon;
  const view = document.getElementById('atlas-view');
  const root = document.documentElement;
  const HAS_HIGHLIGHTS = !!(window.CSS && CSS.highlights && window.Highlight);

  const HL = ['yellow', 'green', 'blue', 'pink'];
  const MARK_KINDS = new Set(['highlight', 'stroke', 'card']); // exported and imported as-is
  const CTX = 32;
  const KEEP_DELETED_DAYS = 30;
  const GESTURE_IDLE_MS = 1500; // safety timer

  /* ---------- tool state (per device) ---------- */

  const TOOL_KEY = 'atlas.ink';
  const tool = {
    hl: false, // highlighter on
    hlColor: 'yellow',
    diag: false, // touch diagnostics overlay
  };
  try {
    const saved = JSON.parse(localStorage.getItem(TOOL_KEY) || '{}') || {};
    const legacy = typeof saved.hl === 'string'; // the previous version kept the highlight colour here
    for (const k of Object.keys(tool)) if (k in saved && typeof saved[k] === typeof tool[k]) tool[k] = saved[k];
    if (legacy && HL.includes(saved.hl)) tool.hlColor = saved.hl;
    if (!HL.includes(tool.hlColor)) tool.hlColor = 'yellow';
  } catch {
    /* defaults */
  }
  let hlErase = false; // session only: an eraser left on by accident shouldn't greet you tomorrow
  const saveTool = () => {
    try {
      localStorage.setItem(TOOL_KEY, JSON.stringify(tool));
    } catch {
      /* not persisted this session */
    }
  };

  /* ---------- small utilities ---------- */

  const now = () => Date.now();
  const clone = (r) => (r ? JSON.parse(JSON.stringify(r)) : r);
  const deleted = (r, extra = {}) => ({ ...r, deleted: true, data: { ...r.data, del: now(), ...extra } });
  const restored = (r) => {
    const data = { ...r.data };
    delete data.del;
    return { ...r, deleted: false, data };
  };
  function commonPrefix(a, b) {
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    return i;
  }
  function commonSuffix(a, b) {
    let i = 0;
    while (i < a.length && i < b.length && a[a.length - 1 - i] === b[b.length - 1 - i]) i++;
    return i;
  }
  function levenshtein(a, b) {
    if (a === b) return 0;
    let prev = new Array(b.length + 1);
    let cur = new Array(b.length + 1);
    for (let j = 0; j <= b.length; j++) prev[j] = j;
    for (let i = 1; i <= a.length; i++) {
      cur[0] = i;
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      [prev, cur] = [cur, prev];
    }
    return prev[b.length];
  }
  const clip = (s) => (s.length > 400 ? s.slice(0, 200) + s.slice(-200) : s);
  function similarity(a, b) {
    if (a === b) return 1;
    const A = clip(a);
    const B = clip(b);
    return 1 - levenshtein(A, B) / Math.max(A.length, B.length, 1);
  }

  /* ---------- per-topic state ---------- */

  let T = null; // the topic on screen
  const prepared = new Map(); // slug → records preloaded during the topic fetch
  let undoStack = [];
  let redoStack = [];
  let pendingReplace = null; // highlight id waiting to be re-attached

  Atlas.preparers.push(async (topic) => {
    prepared.set(topic.slug, await Store.byTopic(topic.slug));
  });

  Atlas.on('leave', teardown);
  Atlas.on('close', closeMenus);
  Atlas.on('paint', ({ topic }) => {
    if (topic) setup(topic);
    syncDock();
  });
  Atlas.on('render', ({ route, topic, opts }) => {
    if (topic && T && opts && opts.mark) jumpToMark(opts.mark);
    if (route.name === 'library') paintLibrary();
    if (route.name === 'settings') paintPencilSettings();
    syncDock();
  });
  Atlas.on('prefs', () => scheduleLayout());

  /* ---------- text index ---------- */

  function buildIndex(prose) {
    const nodes = [];
    const starts = [];
    const pos = new Map();
    let text = '';
    const walker = document.createTreeWalker(prose, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) =>
        n.parentElement && n.parentElement.closest('.anchor, [data-atlas-ui], style, script')
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      pos.set(n, nodes.length);
      nodes.push(n);
      starts.push(text.length);
      text += n.data;
    }
    return { text, nodes, starts, pos };
  }

  const index = () => (T.ix || (T.ix = buildIndex(T.prose)));

  function locate(ix, at) {
    let lo = 0;
    let hi = ix.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ix.starts[mid] <= at) lo = mid;
      else hi = mid - 1;
    }
    const node = ix.nodes[lo];
    return [node, Math.max(0, Math.min(at - ix.starts[lo], node.data.length))];
  }

  function rangeOf(s, e) {
    const ix = index();
    const r = document.createRange();
    const [a, ao] = locate(ix, s);
    const [b, bo] = locate(ix, e);
    r.setStart(a, ao);
    r.setEnd(b, bo);
    return r;
  }

  function offsetOf(node, offset) {
    const ix = index();
    if (node.nodeType === 3) {
      const i = ix.pos.get(node);
      return i == null ? -1 : ix.starts[i] + offset;
    }
    const probe = node.childNodes[offset] || node;
    for (let i = 0; i < ix.nodes.length; i++) {
      const rel = probe.compareDocumentPosition(ix.nodes[i]);
      if (probe === ix.nodes[i] || rel & Node.DOCUMENT_POSITION_FOLLOWING || rel & Node.DOCUMENT_POSITION_CONTAINED_BY) {
        return ix.starts[i];
      }
    }
    return ix.text.length;
  }

  /* Text offset under a point, or -1. Tries both caret APIs: Safari has
     shipped each at different times and either can come back empty. */
  function caretAt(x, y) {
    const tries = [];
    if (document.caretPositionFromPoint) {
      tries.push(() => {
        const p = document.caretPositionFromPoint(x, y);
        return p && [p.offsetNode, p.offset];
      });
    }
    if (document.caretRangeFromPoint) {
      tries.push(() => {
        const r = document.caretRangeFromPoint(x, y);
        return r && [r.startContainer, r.startOffset];
      });
    }
    for (const attempt of tries) {
      let hit = null;
      try {
        hit = attempt();
      } catch {
        hit = null;
      }
      if (!hit || !hit[0] || !T.prose.contains(hit[0])) continue;
      const el = hit[0].nodeType === 1 ? hit[0] : hit[0].parentElement;
      if (el && el.closest('[data-atlas-ui]')) continue;
      const at = offsetOf(hit[0], hit[1]);
      if (at >= 0) return at;
    }
    return -1;
  }

  const WORD = /[\p{L}\p{N}_'’]/u;

  /* Grow a swipe to whole words and drop surrounding whitespace. */
  function snap(text, a, b) {
    let s = Math.min(a, b);
    let e = Math.max(a, b);
    while (s > 0 && WORD.test(text[s - 1]) && WORD.test(text[s] || ' ')) s--;
    while (e < text.length && WORD.test(text[e]) && WORD.test(text[e - 1] || ' ')) e++;
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /\s/.test(text[e - 1])) e--;
    return [s, e];
  }

  function trimSpan(text, [s, e]) {
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /\s/.test(text[e - 1])) e--;
    return e > s ? [s, e] : null;
  }

  /* ---------- text anchors (highlights) ---------- */

  function textAnchor(s, e) {
    const text = index().text;
    return { s, e, q: text.slice(s, e), pre: text.slice(Math.max(0, s - CTX), s), suf: text.slice(e, e + CTX) };
  }

  function contextScore(text, s, e, a) {
    return commonSuffix(text.slice(Math.max(0, s - CTX), s), a.pre || '') + commonPrefix(text.slice(e, e + CTX), a.suf || '');
  }

  /* The four-step re-attach. Returns [start, end] or null (→ tray). */
  function resolveText(a) {
    if (!a || !a.q) return null;
    const text = index().text;
    // 1. Exact: same words at the same place.
    if (text.slice(a.s, a.e) === a.q) return [a.s, a.e];
    // 2. Same words elsewhere; the surrounding context picks the occurrence.
    //    A short quote must bring some of its surroundings, or it would jump
    //    to the same word in another paragraph.
    const len = a.q.length;
    const short = len < 12;
    let best = null;
    let bestScore = -Infinity;
    for (let i = text.indexOf(a.q); i >= 0; i = text.indexOf(a.q, i + 1)) {
      const ctx = contextScore(text, i, i + len, a);
      if (short && ctx < 8) continue;
      const score = ctx - Math.abs(i - a.s) / 1e6;
      if (score > bestScore) {
        bestScore = score;
        best = [i, i + len];
      }
    }
    if (best) return best;
    if (short) return null;
    // 3. Close match, for passages that were lightly reworded.
    return fuzzy(text, a);
  }

  function fuzzy(text, a) {
    const q = a.q;
    const len = q.length;
    const k = Math.min(16, Math.max(4, Math.floor(len / 3)));
    const head = q.slice(0, k);
    const tail = q.slice(-k);
    const cands = [];
    for (let i = text.indexOf(head); i >= 0 && cands.length < 60; i = text.indexOf(head, i + 1)) {
      const j = text.indexOf(tail, i + Math.max(k, Math.floor(len * 0.5) - k));
      cands.push(j >= 0 && j <= i + Math.ceil(len * 1.6) ? [i, j + k] : [i, Math.min(text.length, i + len)]);
    }
    for (let j = text.indexOf(tail); j >= 0 && cands.length < 120; j = text.indexOf(tail, j + 1)) {
      cands.push([Math.max(0, j + k - len), j + k]);
    }
    if ((a.pre || '').length >= 10) {
      const p = text.indexOf(a.pre);
      if (p >= 0) cands.push([p + a.pre.length, Math.min(text.length, p + a.pre.length + len)]);
    }
    if ((a.suf || '').length >= 10) {
      const p = text.indexOf(a.suf);
      if (p >= 0) cands.push([Math.max(0, p - len), p]);
    }
    let best = null;
    let bestSim = 0;
    for (const span of cands) {
      const sim = similarity(text.slice(span[0], span[1]), q);
      if (sim > bestSim) {
        bestSim = sim;
        best = span;
      }
    }
    // 4. Not close enough: the caller sends the mark to the tray.
    return best && bestSim >= 0.72 ? trimSpan(text, best) : null;
  }

  /* ---------- setup / teardown ---------- */

  function setup(topic) {
    teardown();
    const article = view.querySelector('article.topic');
    const prose = article && article.querySelector('.prose');
    if (!prose) return;

    T = { topic, slug: topic.slug, article, prose, recs: new Map(), res: new Map(), orphans: [], ix: null };
    for (const r of prepared.get(topic.slug) || []) if (r.kind === 'highlight') T.recs.set(r.id, r);
    prepared.delete(topic.slug);

    T.top = document.createElement('div');
    T.top.className = 'atlas-ink-top';
    T.top.setAttribute('data-atlas-ui', '');
    article.insertBefore(T.top, prose);

    T.markers = document.createElement('div');
    T.markers.className = 'atlas-markers';
    T.markers.setAttribute('data-atlas-ui', '');
    article.appendChild(T.markers);

    resolveAll();
    paintHighlights();
    layout();

    T.ro = new ResizeObserver(() => scheduleLayout());
    T.ro.observe(prose);
  }

  function teardown() {
    finishGesture(true);
    closeChat(); // leaving the topic ends the side chat (its conversation is kept)
    closeMenus();
    if (HAS_HIGHLIGHTS) {
      for (const c of HL) CSS.highlights.delete(`atlas-hl-${c}`);
      CSS.highlights.delete('atlas-hl-preview');
      CSS.highlights.delete('atlas-hl-flash');
    }
    if (T && T.ro) T.ro.disconnect();
    T = null;
    undoStack = [];
    redoStack = [];
    pendingReplace = null;
  }

  /* ---------- resolving and drawing ---------- */

  const live = (kind) => [...T.recs.values()].filter((r) => r.kind === kind && !r.deleted);

  function resolveAll() {
    T.res.clear();
    T.orphans = [];
    for (const h of live('highlight')) {
      const span = resolveText(h.data.a);
      T.res.set(h.id, span);
      if (!span) T.orphans.push({ kind: 'highlight', rec: h });
    }
  }

  let layoutQueued = false;
  function scheduleLayout() {
    if (layoutQueued || !T) return;
    layoutQueued = true;
    requestAnimationFrame(() => {
      layoutQueued = false;
      if (T) layout();
    });
  }

  function layout() {
    if (!T) return;
    paintMarkers(T.article.getBoundingClientRect());
    paintTop();
    if (explain) placeExplain(); // text size or width changed under an open explanation
  }

  function paintHighlights(hide = null) {
    if (!T || !HAS_HIGHLIGHTS) return;
    const by = { yellow: [], green: [], blue: [], pink: [] };
    for (const h of live('highlight')) {
      if (hide && hide.has(h.id)) continue;
      const span = T.res.get(h.id);
      if (span) (by[h.data.c] || by.yellow).push(rangeOf(span[0], span[1]));
    }
    for (const c of HL) {
      if (by[c].length) CSS.highlights.set(`atlas-hl-${c}`, new Highlight(...by[c]));
      else CSS.highlights.delete(`atlas-hl-${c}`);
    }
  }

  /* A small note marker in the right margin beside every highlight that has
     a note — tap it to read or edit the note. */
  function paintMarkers(art) {
    T.markers.replaceChildren();
    const pr = T.prose.getBoundingClientRect();
    for (const h of live('highlight')) {
      if (!(h.data.n || '').trim()) continue;
      const span = T.res.get(h.id);
      if (!span) continue;
      const rect = rangeOf(span[0], span[1]).getClientRects()[0];
      if (!rect) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `atlas-marker hl-${h.data.c}`;
      b.dataset.hl = h.id;
      b.setAttribute('aria-label', 'Highlight note');
      b.style.left = `${Math.min(pr.right - art.left + 6, window.innerWidth - art.left - 30)}px`;
      b.style.top = `${rect.top - art.top + rect.height / 2 - 13}px`;
      b.innerHTML = icon('note', 15, 1.8);
      T.markers.appendChild(b);
    }
  }

  /* ---------- the strip above the article: orphans ---------- */

  function paintTop() {
    if (!T.orphans.length) {
      T.top.innerHTML = '';
      return;
    }
    const items = T.orphans
      .map(
        (o) => `<li><span class="dot hl-${esc(o.rec.data.c)}"></span><q>${esc((o.rec.data.a.q || '').slice(0, 160))}</q>
          <span class="acts"><button type="button" class="btn small" data-orphan="replace" data-id="${o.rec.id}">Place again</button>
          <button type="button" class="btn small danger" data-orphan="delete" data-id="${o.rec.id}">Delete</button></span></li>`
      )
      .join('');
    const n = T.orphans.length;
    T.top.innerHTML = `<details class="atlas-orphans" open><summary>${n} mark${n === 1 ? '' : 's'} need${n === 1 ? 's' : ''} a new home</summary>
      <p>The text these were attached to has changed. Nothing was deleted — place each one again or remove it.</p><ul>${items}</ul></details>`;
  }

  /* ---------- changes, undo, redo ---------- */

  async function commit(after, before, { undoable = true } = {}) {
    const saved = await Store.put(after.map((r) => ({ id: r.id, kind: r.kind, topic: r.topic, data: r.data, deleted: !!r.deleted })));
    absorb(saved);
    if (undoable) {
      undoStack.push({ before: before.map(clone), after: saved.map(clone) });
      if (undoStack.length > 200) undoStack.shift();
      redoStack = [];
    }
    return saved;
  }

  /* Fold records (local or from sync) into what's on screen. */
  function absorb(records) {
    if (!T) return;
    const mine = records.filter((r) => r.topic === T.slug && r.kind === 'highlight');
    if (!mine.length) return;
    for (const r of mine) T.recs.set(r.id, r);
    resolveAll();
    paintHighlights();
    layout();
  }

  Store.subscribe((records, origin) => {
    if (origin === 'remote') absorb(records);
    refreshSearchCache();
  });

  async function undo() {
    const step = undoStack.pop();
    if (!step) return;
    const back = step.before.map((b, i) => (b ? b : deleted(step.after[i])));
    absorb(await Store.put(back));
    redoStack.push(step);
  }

  async function redo() {
    const step = redoStack.pop();
    if (!step) return;
    absorb(await Store.put(step.after));
    undoStack.push(step);
  }

  /* ---------- touch and pointer input ---------- */

  let gesture = null;
  let watchdog = 0;
  let suppressClick = false; // the one click a mouse drag generates

  const inUi = (t) => !!t.closest('button, input, textarea, select, label, a.btn, [contenteditable], [data-atlas-menu], #atlas-dock');

  function armWatchdog() {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => {
      if (gesture) finishGesture(false);
    }, GESTURE_IDLE_MS);
  }

  /* The only touches ever cancelled: a Pencil on text with the highlighter
     on, and anything while a swipe is in progress. A finger always scrolls. */
  view.addEventListener(
    'touchstart',
    (e) => {
      if (!T) return;
      if (gesture) {
        e.preventDefault();
        return;
      }
      const stylus = Array.from(e.changedTouches).find((t) => t.touchType === 'stylus');
      if (stylus && tool.hl && e.target.closest('.prose') && !e.target.closest('[data-atlas-ui]') && caretAt(stylus.clientX, stylus.clientY) >= 0) {
        e.preventDefault();
      }
    },
    { passive: false }
  );
  view.addEventListener(
    'touchmove',
    (e) => {
      if (gesture) e.preventDefault();
    },
    { passive: false }
  );

  view.addEventListener('pointerdown', (e) => {
    suppressClick = false;
    if (!T || e.button > 0) return;
    if (gesture) finishGesture(false); // a swipe whose lift never came is saved, not lost
    if (tool.hl && (e.pointerType === 'pen' || e.pointerType === 'mouse') && e.target.closest('.prose') && !inUi(e.target) && !e.target.closest('[data-atlas-ui]')) {
      const at = caretAt(e.clientX, e.clientY);
      if (at < 0) return;
      e.preventDefault();
      capture(e);
      closeMenus();
      startHighlight(e, at);
      gesture.mouse = e.pointerType === 'mouse';
      armWatchdog();
    }
  });

  function capture(e) {
    try {
      view.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic or already released */
    }
  }

  view.addEventListener('pointermove', (e) => {
    if (!gesture || e.pointerId !== gesture.id) return;
    e.preventDefault();
    armWatchdog();
    moveHighlight(e);
  });

  // On the whole window: wherever the Pencil lifts, the swipe ends.
  const end = (e) => {
    if (!gesture || e.pointerId !== gesture.id) return;
    finishGesture(e.type === 'pointercancel');
  };
  window.addEventListener('pointerup', end, true);
  window.addEventListener('pointercancel', end, true);

  view.addEventListener(
    'click',
    (e) => {
      if (suppressClick) {
        suppressClick = false;
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true
  );

  function finishGesture(cancelled) {
    const g = gesture;
    if (!g) return;
    gesture = null;
    clearTimeout(watchdog);
    if (g.mouse && !cancelled) suppressClick = true;
    endHighlight(g, cancelled);
  }

  /* ---------- highlighting ---------- */

  function startHighlight(e, at) {
    root.style.setProperty('--hl-preview', `var(--hl-${tool.hlColor})`);
    gesture = { type: 'hl', id: e.pointerId, start: at, end: at, x: e.clientX, y: e.clientY, moved: false, erase: hlErase };
    if (hlErase) previewErase(gesture);
  }

  // What a highlighter-eraser stroke takes away: everything it crossed, or
  // for a tap, the highlight under the Pencil.
  function erasedBy(g) {
    if (!g.moved) return highlightsAt(g.start).slice(0, 1);
    const s = Math.min(g.start, g.end);
    const e = Math.max(g.start, g.end) + 1;
    return live('highlight').filter((h) => {
      const span = T.res.get(h.id);
      return span && span[0] < e && span[1] > s;
    });
  }

  function previewErase(g) {
    paintHighlights(new Set(erasedBy(g).map((h) => h.id)));
  }

  function moveHighlight(e) {
    const g = gesture;
    if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > 6) g.moved = true;
    const at = caretAt(e.clientX, e.clientY);
    if (at >= 0) g.end = at;
    if (g.erase) return previewErase(g);
    if (!HAS_HIGHLIGHTS || !g.moved) return;
    const [s, en] = snap(index().text, g.start, g.end);
    if (en > s) CSS.highlights.set('atlas-hl-preview', new Highlight(rangeOf(s, en)));
  }

  async function endHighlight(g, cancelled) {
    if (HAS_HIGHLIGHTS) CSS.highlights.delete('atlas-hl-preview');
    if (g.erase) {
      const gone = !cancelled && T ? erasedBy(g) : [];
      if (!gone.length) return paintHighlights();
      await commit(gone.map((h) => deleted(h)), gone);
      Atlas.toast(gone.length === 1 ? 'Highlight removed.' : `${gone.length} highlights removed.`, { action: 'Undo', onAction: undo });
      return;
    }
    if (cancelled || !T) return;
    if (!g.moved) {
      const hits = highlightsAt(g.start);
      if (hits.length) openHighlightMenu(hits);
      return;
    }
    const [s, e] = snap(index().text, g.start, g.end);
    if (e - s < 1) return;
    await saveHighlight(s, e);
  }

  async function saveHighlight(s, e, extra = {}) {
    if (pendingReplace) {
      const rec = T.recs.get(pendingReplace);
      pendingReplace = null;
      if (rec) {
        await commit([{ ...rec, deleted: false, data: { ...rec.data, a: textAnchor(s, e) } }], [rec]);
        Atlas.toast('Highlight re-attached.');
        return rec;
      }
    }
    const rec = {
      id: Store.newId('h'),
      kind: 'highlight',
      topic: T.slug,
      data: { a: textAnchor(s, e), c: extra.color || tool.hlColor, n: extra.note || '', at: now() },
    };
    await commit([rec], [null]);
    return rec;
  }

  function highlightsAt(at) {
    return live('highlight')
      .filter((h) => {
        const span = T.res.get(h.id);
        return span && at >= span[0] && at < span[1];
      })
      .sort((a, b) => (b.data.at || 0) - (a.data.at || 0));
  }

  /* ---------- clicks: note markers and the tray ---------- */

  view.addEventListener('click', async (e) => {
    if (!T) return;
    const marker = e.target.closest('.atlas-marker');
    if (marker) {
      const h = T.recs.get(marker.dataset.hl);
      if (h) openHighlightMenu([h], marker.getBoundingClientRect());
      return;
    }
    const orphan = e.target.closest('[data-orphan]');
    if (orphan) {
      e.preventDefault();
      const id = orphan.dataset.id;
      const rec = T.recs.get(id);
      const act = orphan.dataset.orphan;
      if (act === 'replace') {
        pendingReplace = id;
        if (!tool.hl) setHighlighter(true);
        Atlas.toast('Swipe the Pencil across the passage this highlight belongs to — or select it with a finger.');
      } else if (act === 'delete' && rec) {
        await commit([deleted(rec)], [rec]);
      }
    }
  });

  /* ---------- tapping a highlight ---------- */

  view.addEventListener('click', (e) => {
    if (!T) return;
    if (e.target.closest('a, button, [data-atlas-ui]') || !T.prose.contains(e.target)) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    const at = caretAt(e.clientX, e.clientY);
    if (at < 0) return;
    const hits = highlightsAt(at);
    if (hits.length) openHighlightMenu(hits);
  });

  /* ---------- floating menus ---------- */

  let menu = null;

  function closeMenus() {
    if (menu) {
      menu.remove();
      menu = null;
    }
    if (explain) {
      explain = null; // a reply still on its way is dropped
      paintExplainMark(); // back to the chat's passage, if a chat is open
    }
    hideSelectionBar();
  }

  function placeMenu(el, rect) {
    document.body.appendChild(el);
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.max(10, Math.min(window.innerWidth - w - 10, rect.left + rect.width / 2 - w / 2));
    let top = rect.bottom + 10;
    if (top + h > window.innerHeight - 20) top = Math.max(10, rect.top - h - 10);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }

  function newMenu(extraClass = '') {
    closeMenus();
    menu = document.createElement('div');
    menu.className = `atlas-menu ${extraClass}`.trim();
    menu.setAttribute('data-atlas-menu', '');
    menu.setAttribute('data-atlas-ui', '');
    return menu;
  }

  function highlightRect(h) {
    const span = T.res.get(h.id);
    if (!span) return null;
    return rangeOf(span[0], span[1]).getClientRects()[0] || null;
  }

  function openHighlightMenu(hits, rect) {
    const h = hits[0];
    rect = rect || highlightRect(h);
    if (!rect) return;
    const m = newMenu();
    const others = hits.slice(1);
    m.innerHTML = `
      ${others.length ? `<div class="menu-note">${hits.length} highlights overlap here · <button type="button" data-menu="next">Next</button></div>` : ''}
      <div class="menu-row">${HL.map((c) => `<button type="button" class="swatch hl-${c}${h.data.c === c ? ' on' : ''}" data-menu="color" data-c="${c}" aria-label="${c}"></button>`).join('')}
        <span class="menu-sep"></span>
        <button type="button" data-menu="note">${icon('note', 16)} ${h.data.n ? 'Edit note' : 'Note'}</button>
        <button type="button" data-menu="copy">Copy</button>
        <button type="button" data-menu="delete" class="danger">${svgIcon('trash', 16)} Remove</button></div>
      ${h.data.n ? `<div class="menu-text">${esc(h.data.n)}</div>` : ''}`;
    m.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-menu]');
      if (!b) return;
      const act = b.dataset.menu;
      const cur = T && T.recs.get(h.id);
      if (!cur) return closeMenus();
      if (act === 'next') return openHighlightMenu([...others, h]);
      if (act === 'color') {
        await commit([{ ...cur, data: { ...cur.data, c: b.dataset.c } }], [cur]);
        tool.hlColor = b.dataset.c;
        saveTool();
        syncDock();
        closeMenus();
      } else if (act === 'copy') {
        try {
          await navigator.clipboard.writeText(cur.data.a.q);
          Atlas.toast('Copied.');
        } catch {
          Atlas.toast('Copying isn’t allowed here.');
        }
        closeMenus();
      } else if (act === 'delete') {
        await commit([deleted(cur)], [cur]);
        closeMenus();
        Atlas.toast('Highlight removed.', { action: 'Undo', onAction: undo });
      } else if (act === 'note') {
        openNoteEditor(cur, rect);
      }
    });
    placeMenu(m, rect);
  }

  function openNoteEditor(h, rect, { isNew } = {}) {
    const m = newMenu('atlas-note-editor');
    m.innerHTML = `<div class="menu-quote">“${esc(h.data.a.q.slice(0, 140))}${h.data.a.q.length > 140 ? '…' : ''}”</div>
      <textarea id="atlas-hl-note" rows="4" placeholder="Your note — type, or handwrite with the Pencil">${esc(h.data.n || '')}</textarea>
      <div class="menu-row end"><button type="button" data-menu="cancel">${isNew ? 'Skip' : 'Cancel'}</button><button type="button" class="primary" data-menu="save">Save note</button></div>`;
    m.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-menu]');
      if (!b) return;
      if (b.dataset.menu === 'save') {
        const cur = T && T.recs.get(h.id);
        const text = m.querySelector('textarea').value;
        if (cur) await commit([{ ...cur, data: { ...cur.data, n: text.trim() ? text : '' } }], [cur]);
      }
      closeMenus();
    });
    placeMenu(m, rect);
    const area = m.querySelector('textarea');
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
  }

  // An explanation stays open while you scroll the page under it (a finger
  // that starts on the text may be scrolling); only a tap outside closes it.
  let outsideTap = null;
  document.addEventListener('pointerdown', (e) => {
    outsideTap = null;
    if (!menu || menu.contains(e.target) || e.target.closest('.atlas-marker')) return;
    if (explain && menu === explain.el) outsideTap = { id: e.pointerId, x: e.clientX, y: e.clientY };
    else closeMenus();
  });
  document.addEventListener('pointerup', (e) => {
    const t = outsideTap;
    outsideTap = null;
    if (t && t.id === e.pointerId && Math.hypot(e.clientX - t.x, e.clientY - t.y) < 10 && explain && menu === explain.el) closeMenus();
  });
  document.addEventListener('pointercancel', () => (outsideTap = null));
  window.addEventListener(
    'scroll',
    () => {
      if (menu && !menu.classList.contains('atlas-note-editor') && !menu.classList.contains('atlas-explain')) closeMenus();
    },
    { passive: true }
  );

  /* ---------- a finger selection: highlight it or note it ---------- */

  let selBar = null;
  let selSpan = null;

  function hideSelectionBar() {
    if (selBar) selBar.hidden = true;
    selSpan = null;
  }

  function showSelectionBar(rect) {
    if (!selBar) {
      selBar = document.createElement('div');
      selBar.className = 'atlas-menu atlas-selbar';
      selBar.setAttribute('data-atlas-menu', '');
      selBar.setAttribute('data-atlas-ui', '');
      // Remember the selection the moment a button is pressed: on iOS the tap
      // itself can collapse the selection before the click arrives.
      let pressed = null;
      selBar.addEventListener('pointerdown', (e) => {
        pressed = selSpan;
        e.preventDefault();
      });
      selBar.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-sel]');
        const span = pressed || selSpan;
        pressed = null;
        if (!b || !span || !T) return;
        const [s, en] = span;
        if (b.dataset.sel === 'explain') {
          // Too long: say so and leave the selection alone to be trimmed.
          if (b.getAttribute('aria-disabled') === 'true') return Atlas.toast('Select a shorter passage to explain.');
          hideSelectionBar();
          const r0 = window.getSelection();
          if (r0) r0.removeAllRanges();
          return openExplain(s, en);
        }
        const rect2 = selBar.getBoundingClientRect();
        hideSelectionBar();
        const r = window.getSelection();
        if (r) r.removeAllRanges();
        if (b.dataset.sel === 'note') {
          const rec = await saveHighlight(s, en);
          openNoteEditor(T.recs.get(rec.id) || rec, rect2, { isNew: true });
        } else {
          await saveHighlight(s, en, { color: b.dataset.sel });
          tool.hlColor = b.dataset.sel;
          saveTool();
          syncDock();
        }
      });
      document.body.appendChild(selBar);
    }
    const words = selSpan ? squash(index().text.slice(selSpan[0], selSpan[1])) : '';
    const explainBtn =
      words.replace(/\s/g, '').length < 2
        ? ''
        : `<span class="menu-sep"></span><button type="button" class="sel-explain" data-sel="explain"${
            words.length > EXPLAIN_MAX ? ' aria-disabled="true" title="Select a shorter passage to explain"' : ''
          }>${svgIcon('sparkle', 16)} Explain</button>`;
    selBar.innerHTML = pendingReplace
      ? `<div class="menu-row"><button type="button" class="primary" data-sel="${esc(tool.hlColor)}">Attach highlight here</button></div>`
      : `<div class="menu-row">${HL.map((c) => `<button type="button" class="swatch hl-${c}" data-sel="${c}" aria-label="Highlight ${c}"></button>`).join('')}
         <span class="menu-sep"></span><button type="button" data-sel="note">${icon('note', 16)} Note</button>${explainBtn}</div>`;
    selBar.hidden = false;
    const w = selBar.offsetWidth;
    const h = selBar.offsetHeight;
    // Below the selection: iOS puts its own Copy / Look Up menu above it.
    let top = rect.bottom + 14;
    if (top + h > window.innerHeight - 16) top = Math.max(10, rect.top - h - 56);
    selBar.style.left = `${Math.max(10, Math.min(window.innerWidth - w - 10, rect.left + rect.width / 2 - w / 2))}px`;
    selBar.style.top = `${top}px`;
  }

  let selTimer = 0;
  document.addEventListener('selectionchange', () => {
    clearTimeout(selTimer);
    selTimer = setTimeout(() => {
      if (!T || gesture) return hideSelectionBar();
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) return hideSelectionBar();
      const r = sel.getRangeAt(0);
      if (!T.prose.contains(r.commonAncestorContainer)) return hideSelectionBar();
      const s = offsetOf(r.startContainer, r.startOffset);
      const e = offsetOf(r.endContainer, r.endOffset);
      if (s < 0 || e < 0) return hideSelectionBar();
      const span = trimSpan(index().text, [Math.min(s, e), Math.max(s, e)]);
      if (!span) return hideSelectionBar();
      if (explain) closeMenus(); // a new selection replaces the open explanation
      selSpan = span;
      showSelectionBar(r.getBoundingClientRect());
    }, 220);
  });

  /* ---------- Explain: a short AI explanation beside the text ----------

     Select a word or passage, tap Explain: the passage stays tinted and a card
     opens next to it (a bottom sheet on a phone). The card sits in the page,
     so it scrolls with the text instead of covering it, and only a tap
     outside, ×, Esc or leaving the topic closes it. */

  const EXPLAIN_MAX = 600; // the server's limit, in characters
  const EXPLAIN_CONTEXT = 1500;
  const EXPLAIN_TIMEOUT = 25000;
  const OFFLINE_MSG = 'You’re offline — explanations need a connection.';
  const BLOCKS = 'p, li, td, th, blockquote, figcaption, dd, dt, summary, h2, h3, h4, .callout-body';
  const explainCache = new Map(); // text + context → Promise<{ explanation, kind }>, this session only
  const narrowMQ = window.matchMedia('(max-width: 639px)');
  const reduceMQ = window.matchMedia('(prefers-reduced-motion: reduce)');
  let explain = null; // { el, span, mode, side, text, payload, result }
  let chat = null; // the open side chat — see "Follow-up chat" below

  const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();

  class ExplainError extends Error {}

  /* Where the passage sits: its paragraph (for context) and the heading above it. */
  function explainPayload(s, e) {
    const text = squash(index().text.slice(s, e));
    const r = rangeOf(s, e);
    const elOf = (n) => (n.nodeType === 1 ? n : n.parentElement);
    const inProse = (el) => (el && T.prose.contains(el) && el !== T.prose ? el : null);
    const block =
      inProse(elOf(r.commonAncestorContainer).closest(BLOCKS)) || inProse(elOf(r.startContainer).closest(BLOCKS));
    let context = '';
    if (block) {
      const full = squash(
        [...block.childNodes].map((n) => (n.nodeType === 1 && n.matches('.anchor, [data-atlas-ui]') ? '' : n.textContent)).join('')
      );
      if (full.length <= EXPLAIN_CONTEXT) context = full;
      else {
        // A long block: a window centred on the passage.
        const at = Math.max(0, full.indexOf(text.slice(0, 60)));
        const from = Math.max(0, Math.min(full.length - EXPLAIN_CONTEXT, at - (EXPLAIN_CONTEXT - text.length) / 2));
        context = full.slice(Math.floor(from), Math.floor(from) + EXPLAIN_CONTEXT);
      }
    }
    let section = '';
    for (const h of T.prose.querySelectorAll('h2, h3')) {
      if (h.compareDocumentPosition(r.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING) section = squash(h.textContent.replace(/^#/, ''));
      else break;
    }
    const payload = { text, topic: T.topic.title || '' };
    if (context && context !== text) payload.context = context;
    if (section) payload.section = section.slice(0, 200);
    return payload;
  }

  /* One POST to {API}/explain — through sync.js when it's there, so the
     signed-in token and the macOS bridge are shared; plain fetch otherwise.
     The follow-up chat uses the same path (it adds `messages`). */
  function explainRequest(payload, timeout = EXPLAIN_TIMEOUT) {
    const sync = window.AtlasSync;
    let call;
    if (sync && typeof sync.request === 'function') call = sync.request('/explain', payload, { timeout });
    else {
      const api = String(Atlas.data.api || '/api/ipad').replace(/\/$/, '');
      const ctl = new AbortController();
      setTimeout(() => ctl.abort(), timeout);
      call = fetch(`${api}/explain`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: ctl.signal,
        cache: 'no-store',
      });
    }
    // The macOS bridge has no timeout of its own on this side.
    let timer = 0;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new ExplainError('That took too long — try again in a moment.')), timeout + 500);
    });
    return Promise.race([call, late]).finally(() => clearTimeout(timer));
  }

  /* POST and read the JSON. Resolves { res, data }; a connection problem
     throws an ExplainError with a reader-facing message. */
  async function explainPost(payload, { timeout = EXPLAIN_TIMEOUT, offline = OFFLINE_MSG } = {}) {
    if (navigator.onLine === false) throw new ExplainError(offline);
    let res;
    try {
      res = await explainRequest(payload, timeout);
    } catch (err) {
      if (err instanceof ExplainError) throw err;
      throw new ExplainError(err && err.name === 'AbortError' ? 'That took too long — try again in a moment.' : offline);
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { res, data };
  }

  /* The server's own words when it sent some, else ours for the status. */
  function explainFailure(res, data, table, fallback) {
    const msg = data && typeof data.error === 'string' && data.error.trim() ? data.error.trim().slice(0, 240) : '';
    const err = new ExplainError(msg || table[res.status] || fallback);
    err.retry = res.status !== 400 && res.status !== 413;
    return err;
  }

  const STATUS_MSG = {
    400: 'That selection can’t be explained — try a different one.',
    413: 'Select a shorter passage to explain.',
    429: 'Lots of explanations just now — try again in a minute.',
    502: 'Couldn’t get an explanation just now — try again.',
    503: 'Explanations aren’t available right now.',
  };

  // One key per selection, shared by the explanation cache and the chats.
  const explainKey = (payload) => `${payload.text}\u0000${payload.context || ''}`;

  function fetchExplanation(payload) {
    const key = explainKey(payload);
    if (explainCache.has(key)) return explainCache.get(key);
    const job = (async () => {
      const { res, data } = await explainPost(payload);
      if (res.ok && data && typeof data.explanation === 'string' && data.explanation.trim()) {
        return { explanation: data.explanation.trim(), kind: data.kind === 'word' ? 'word' : 'passage' };
      }
      throw explainFailure(res, data, STATUS_MSG, 'Couldn’t get an explanation — try again.');
    })();
    explainCache.set(key, job);
    job.catch(() => explainCache.delete(key)); // only answers are kept
    return job;
  }

  /* Light markdown → HTML: escaped first, then only **bold**, `code` and
     paragraphs (blank lines); single newlines become line breaks. */
  function explainHtml(md) {
    return String(md)
      .replace(/\r\n?/g, '\n')
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => {
        const html = p
          .split(/(`[^`\n]+`)/)
          .map((part, i) =>
            i % 2
              ? `<code>${esc(part.slice(1, -1))}</code>`
              : esc(part)
                  .replace(/\*\*(?=\S)([^*]+?)\*\*/g, '<strong>$1</strong>')
                  .replace(/^[-*] /gm, '• ')
                  .replace(/\n/g, '<br>')
          )
          .join('');
        return `<p>${html}</p>`;
      })
      .join('');
  }
  const explainPlain = (md) => String(md).replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`\n]+)`/g, '$1');

  function openExplain(s, e) {
    if (!T) return;
    const payload = explainPayload(s, e);
    if (payload.text.replace(/\s/g, '').length < 2) return;
    if (payload.text.length > EXPLAIN_MAX) return Atlas.toast('Select a shorter passage to explain.');

    const m = newMenu('atlas-explain');
    m.setAttribute('role', 'dialog');
    m.setAttribute('aria-label', 'Explanation');
    m.tabIndex = -1;
    const st = { el: m, span: [s, e], text: payload.text, payload, result: null, mode: '', side: '' };
    explain = st;
    paintExplainMark();

    const guess = /\s/.test(payload.text) ? 'passage' : 'word';
    m.innerHTML = `<div class="ex-grab" aria-hidden="true"></div>
      <div class="ex-head"><span class="ex-label">${svgIcon('sparkle', 14)}<span>${guess === 'word' ? 'Meaning' : 'Explain'}</span></span>
        <button type="button" class="ex-close" data-ex="close" aria-label="Close">${svgIcon('close', 16)}</button></div>
      <div class="ex-quote">${esc(payload.text)}</div>
      <div class="ex-body" aria-live="polite"></div>
      <div class="ex-ask" hidden><input type="text" class="ex-ask-field" placeholder="Ask a follow-up…" enterkeyhint="send"
        autocomplete="off" autocapitalize="sentences" aria-label="Ask a follow-up question"><button type="button" class="ex-ask-send" data-ex="ask" aria-label="Ask">${svgIcon('send', 16)}</button></div>
      <div class="ex-foot"><span>Gemini · can be imprecise</span><span class="ex-acts"></span></div>`;
    document.body.appendChild(m);

    m.addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-ex]');
      if (!b) return;
      const act = b.dataset.ex;
      if (act === 'close') closeMenus();
      else if (act === 'retry') load();
      else if (act === 'ask') startChat();
      else if (act === 'copy' && st.result) {
        try {
          await navigator.clipboard.writeText(explainPlain(st.result.explanation));
          b.textContent = 'Copied';
          setTimeout(() => b.isConnected && (b.textContent = 'Copy'), 1400);
        } catch {
          Atlas.toast('Copying isn’t allowed here.');
        }
      }
    });

    const body = m.querySelector('.ex-body');
    const acts = m.querySelector('.ex-acts');
    const label = m.querySelector('.ex-label > span');
    const ask = m.querySelector('.ex-ask');
    const field = m.querySelector('.ex-ask-field');

    /* The follow-up field: a tap (or click) opens the side chat with its
       composer focused, taking along anything typed here; Enter with text
       asks straight away. A touch never focuses the field itself, so the
       keyboard comes up once, in the chat. */
    const startChat = (sendNow = false) => openChat(st, field.value, sendNow);
    let touch = null;
    field.addEventListener('touchstart', (ev) => (touch = ev.touches[0] ? [ev.touches[0].clientX, ev.touches[0].clientY] : null), { passive: true });
    field.addEventListener(
      'touchend',
      (ev) => {
        const t = ev.changedTouches[0];
        if (!touch || !t || Math.hypot(t.clientX - touch[0], t.clientY - touch[1]) > 10) return;
        ev.preventDefault();
        startChat();
      },
      { passive: false }
    );
    field.addEventListener('mousedown', (ev) => ev.preventDefault());
    field.addEventListener('click', () => startChat());
    field.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.isComposing) {
        ev.preventDefault();
        startChat(!!field.value.trim());
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        closeMenus();
      }
    });

    async function load() {
      body.innerHTML = '<div class="ex-skel" aria-label="Loading explanation"><span></span><span></span><span></span></div>';
      acts.innerHTML = '';
      try {
        const result = await fetchExplanation(payload);
        if (explain !== st) return;
        st.result = result;
        label.textContent = result.kind === 'word' ? 'Meaning' : 'Explain';
        body.innerHTML = explainHtml(result.explanation);
        acts.innerHTML = '<button type="button" data-ex="copy">Copy</button>';
        const conv = chats.get(explainKey(payload));
        field.placeholder = conv && conv.messages.length > 1 ? 'Continue the conversation…' : 'Ask a follow-up…';
        ask.hidden = false;
      } catch (err) {
        if (explain !== st) return;
        const msg = err instanceof ExplainError ? err.message : 'Couldn’t get an explanation — try again.';
        body.innerHTML = `<p class="ex-error">${esc(msg)}</p>`;
        ask.hidden = true;
        acts.innerHTML = err && err.retry === false ? '' : '<button type="button" data-ex="retry">Try again</button>';
      }
      placeExplain();
    }

    placeExplain(true);
    try {
      m.focus({ preventScroll: true });
    } catch {
      /* focus is a nicety */
    }
    load();
  }

  /* A card under the passage (or above it when there's no room), in page
     coordinates so it travels with the text; a bottom sheet on a phone. */
  function placeExplain(first = false) {
    const st = explain;
    if (!st || !T) return;
    const m = st.el;
    const r = rangeOf(st.span[0], st.span[1]);
    const rects = [...r.getClientRects()].filter((x) => x.width || x.height);
    const box = r.getBoundingClientRect();
    const vh = window.innerHeight;
    const vw = window.innerWidth;

    if (narrowMQ.matches) {
      if (st.mode !== 'sheet') {
        m.classList.add('sheet');
        m.classList.remove('above');
        m.style.left = m.style.top = m.style.maxHeight = '';
        st.mode = 'sheet';
      }
      // Keep the passage visible above the sheet.
      if (first) {
        const sheetTop = vh - Math.max(m.offsetHeight, vh * 0.42);
        if (box.bottom > sheetTop - 16) {
          window.scrollBy({ top: box.top - vh * 0.22, behavior: reduceMQ.matches ? 'auto' : 'smooth' });
        }
      }
      return;
    }
    if (st.mode !== 'card') {
      m.classList.remove('sheet');
      st.mode = 'card';
    }

    // Anchor to the line the passage starts on (for a word) or the whole
    // passage; horizontally centred on it, clamped to the screen.
    const first_ = rects[0] || box;
    const last = rects[rects.length - 1] || box;
    const w = m.offsetWidth;
    const cx = rects.length > 1 ? box.left + box.width / 2 : first_.left + first_.width / 2;
    const left = Math.max(10, Math.min(vw - w - 10, cx - w / 2));
    const barH = (document.getElementById('atlas-bar') || { offsetHeight: 56 }).offsetHeight || 56;
    const below = vh - last.bottom - 24;
    const above = first_.top - barH - 20;
    const EST = 250; // roughly a loaded card; choosing the side once keeps it from hopping
    if (first || !st.side) st.side = below >= EST || below >= above ? 'below' : 'above';
    const room = st.side === 'below' ? below : above;
    m.style.maxHeight = `${Math.max(180, Math.min(480, room))}px`;
    m.classList.toggle('above', st.side === 'above');
    m.style.left = `${left + window.scrollX}px`;
    m.style.top = `${(st.side === 'below' ? last.bottom + 10 : first_.top - 10) + window.scrollY}px`;
  }

  window.addEventListener('resize', () => explain && placeExplain());

  /* ---------- Follow-up chat: keep asking about the same passage ----------

     "Ask a follow-up…" in a loaded explanation opens a side chat: a panel on
     the right on a wide screen (no scrim, so the lesson stays readable and
     scrollable), a bottom sheet under 900px. Opening it closes the card but
     the passage stays tinted until the chat closes (×, Esc, or leaving the
     topic). Tapping in the lesson doesn't close it: it isn't one of the
     floating menus. Conversations live for the session, one per selection
     (keyed like the explanation cache), so explaining the same passage again
     and asking resumes where you left off.

     The server is stateless: every question sends the selection again plus
     the whole conversation, starting with the explanation, to the same
     /explain path ({ ...payload, messages }) → { reply }. */

  const CHAT_TIMEOUT = 30000;
  const CHAT_MAX_Q = 1000; // characters in a question (the server's limit)
  const CHAT_MAX_TURNS = 20; // messages per request, explanation included
  const CHAT_MAX_ANSWER = 4000; // the server keeps this much of each answer
  const CHAT_MAX_CHARS = 22000; // the server allows 24,000 across the conversation
  const CHAT_MAX_BYTES = 30000; // the macOS bridge takes 32 KB per request
  const CHAT_OFFLINE = 'You’re offline — follow-ups need a connection.';
  const CHAT_STATUS = {
    400: 'That question couldn’t be sent — try rewording it.',
    413: 'That question is too long — keep it under about 1,000 characters.',
    429: 'Lots of questions just now — try again in a minute.',
    502: 'Couldn’t get an answer just now — try again.',
    503: 'Follow-ups aren’t available right now.',
  };
  const CHAT_CHIPS = ['Give me an example', 'Explain it more simply', 'How is this used in real systems?'];
  const chats = new Map(); // explainKey → { key, payload, slug, span, messages, pending, error, seq, draft }
  let msgId = 0;
  const message = (role, text) => ({ id: ++msgId, role, text });

  /* The passage tint: the open card's passage, else the open chat's. */
  function paintExplainMark() {
    if (!HAS_HIGHLIGHTS) return;
    const span = explain ? explain.span : chat && T && chat.conv.slug === T.slug ? chat.conv.span : null;
    if (span) CSS.highlights.set('atlas-explain', new Highlight(rangeOf(span[0], span[1])));
    else CSS.highlights.delete('atlas-explain');
  }

  /* What goes on the wire: the explanation, then as many of the latest
     exchanges as fit the server's limits (older ones drop out in pairs, so
     the turns still alternate and end with the new question). */
  function chatBody(conv) {
    const wire = conv.messages.map((m) => ({ role: m.role, text: m.role === 'assistant' ? m.text.slice(0, CHAT_MAX_ANSWER) : m.text }));
    const first = wire[0];
    let rest = wire.slice(1);
    const body = () => ({ ...conv.payload, messages: [first, ...rest] });
    const chars = () => rest.reduce((n, m) => n + m.text.length, first.text.length);
    const bytes = () => new TextEncoder().encode(JSON.stringify(body())).length;
    while (rest.length > 1 && (1 + rest.length > CHAT_MAX_TURNS || chars() > CHAT_MAX_CHARS || bytes() > CHAT_MAX_BYTES)) rest = rest.slice(2);
    return body();
  }

  async function fetchReply(conv) {
    const { res, data } = await explainPost(chatBody(conv), { timeout: CHAT_TIMEOUT, offline: CHAT_OFFLINE });
    if (res.ok && data && typeof data.reply === 'string' && data.reply.trim()) return data.reply.trim();
    throw explainFailure(res, data, CHAT_STATUS, 'Couldn’t get an answer — try again.');
  }

  /* Ask (or re-ask) the conversation's last question. */
  async function askChat(conv) {
    const seq = ++conv.seq;
    conv.pending = true;
    conv.error = null;
    if (chat && chat.conv === conv) {
      chat.stick = true;
      syncChat();
    }
    let reply = null;
    try {
      reply = await fetchReply(conv);
    } catch (err) {
      if (conv.seq !== seq) return; // New chat, or a newer question
      conv.error = { msg: err instanceof ExplainError ? err.message : 'Couldn’t get an answer — try again.', retry: !(err && err.retry === false) };
    }
    if (conv.seq !== seq) return;
    if (reply) conv.messages.push(message('assistant', reply));
    conv.pending = false;
    if (chat && chat.conv === conv) syncChat({ answered: !!reply });
  }

  function sendQuestion(conv, raw) {
    const text = String(raw || '').replace(/\r\n?/g, '\n').trim();
    if (!text || conv.pending) return false;
    if (text.length > CHAT_MAX_Q) {
      Atlas.toast('Keep a question under 1,000 characters.');
      return false;
    }
    // A question that failed is replaced by the next one.
    if (conv.messages[conv.messages.length - 1].role === 'user') conv.messages.pop();
    conv.messages.push(message('user', text));
    askChat(conv);
    return true;
  }

  /* From a loaded explanation card: open (or switch) the chat to its passage. */
  function openChat(st, text = '', sendNow = false) {
    if (!T || !st || !st.result || explain !== st) return;
    const key = explainKey(st.payload);
    let conv = chats.get(key);
    if (!conv) {
      conv = { key, payload: st.payload, slug: T.slug, span: st.span, messages: [message('assistant', st.result.explanation)], pending: false, error: null, seq: 0, draft: '' };
      chats.set(key, conv);
    } else {
      conv.slug = T.slug;
      conv.span = st.span;
    }
    closeMenus(); // the card goes; paintExplainMark() below keeps its passage tinted
    if (!chat) holdPassage(conv.span); // the column is about to slide left
    showChat(conv);
    revealPassage(conv);
    const typed = String(text || '');
    if (sendNow && typed.trim() && !conv.pending) {
      chat.input.value = '';
      sendQuestion(conv, typed);
    } else if (typed.trim()) chat.input.value = typed;
    syncComposer();
    try {
      chat.input.focus({ preventScroll: true });
      const n = chat.input.value.length;
      chat.input.setSelectionRange(n, n);
    } catch {
      /* focus is a nicety */
    }
  }

  /* The side panel pushes the reading column left (app.css), and back when it
     closes. Call this just before the change: it notes where the passage is
     on screen, then scrolls by however far it drifts on each frame while the
     lines rewrap, so the reader keeps their place. */
  function holdPassage(span, ms = 480) {
    if (!span || !T || window.innerWidth < 900) return;
    let r;
    let y0;
    try {
      r = rangeOf(span[0], span[1]);
      const box = r.getBoundingClientRect();
      if (!box.height || box.bottom < 0 || box.top > window.innerHeight) return;
      y0 = box.top;
    } catch {
      return;
    }
    const end = performance.now() + ms;
    const tick = () => {
      const d = r.getBoundingClientRect().top - y0;
      if (Math.abs(d) >= 1) window.scrollBy(0, d);
      if (performance.now() < end) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /* As a bottom sheet the chat covers the lower part of the screen: bring the
     passage it's about into the strip above it. (The side panel leaves the
     reading column where it is.) */
  function revealPassage(conv) {
    if (!chat || window.innerWidth >= 900 || !T || conv.slug !== T.slug) return;
    const box = rangeOf(conv.span[0], conv.span[1]).getBoundingClientRect();
    const bar = document.getElementById('atlas-bar');
    const barBottom = bar ? bar.getBoundingClientRect().bottom : 56;
    const sheetTop = window.innerHeight - chat.el.offsetHeight;
    if (box.top >= barBottom + 8 && box.bottom <= sheetTop - 12) return;
    const room = sheetTop - barBottom;
    const y = box.height < room - 24 ? barBottom + (room - box.height) / 2 : barBottom + 12;
    window.scrollBy({ top: box.top - y, behavior: reduceMQ.matches ? 'auto' : 'smooth' });
  }

  function showChat(conv) {
    if (chat && chat.conv === conv) return paintExplainMark();
    if (chat) {
      chat.conv.draft = chat.input.value; // switching passages keeps each one's draft
      chat.thread.replaceChildren();
    } else buildChat();
    chat.conv = conv;
    chat.stick = true;
    chat.quote.textContent = conv.payload.text;
    chat.input.value = conv.draft || '';
    syncChat();
    paintExplainMark();
  }

  function buildChat() {
    const el = document.createElement('aside');
    el.className = 'atlas-chat';
    el.setAttribute('data-atlas-ui', '');
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Ask about this passage');
    el.innerHTML = `<div class="ch-grab" aria-hidden="true"></div>
      <div class="ch-top">
        <div class="ch-head"><span class="ch-title">${svgIcon('sparkle', 16)}<span>Ask about this</span></span>
          <span class="ch-head-acts"><button type="button" class="ch-new" data-ch="new" hidden>New chat</button>
          <button type="button" class="ch-close" data-ch="close" aria-label="Close">${svgIcon('close', 17)}</button></span></div>
        <div class="ch-quote"></div>
      </div>
      <div class="ch-thread" aria-live="polite"></div>
      <form class="ch-compose" novalidate>
        <textarea class="ch-input" rows="1" placeholder="Ask a follow-up…" enterkeyhint="send" autocapitalize="sentences"
          aria-label="Your question"></textarea>
        <button type="submit" class="ch-send" aria-label="Send" disabled>${svgIcon('send', 17)}</button>
      </form>
      <div class="ch-foot"><span>Gemini · can be imprecise</span><span class="ch-count" aria-live="polite"></span></div>`;
    document.body.appendChild(el);
    root.classList.add('atlas-chat-open');
    chat = {
      el,
      conv: null,
      stick: true,
      quote: el.querySelector('.ch-quote'),
      thread: el.querySelector('.ch-thread'),
      form: el.querySelector('.ch-compose'),
      input: el.querySelector('.ch-input'),
      send: el.querySelector('.ch-send'),
      count: el.querySelector('.ch-count'),
      newBtn: el.querySelector('.ch-new'),
    };
    const c = chat;

    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ch]');
      if (!b || chat !== c) return;
      const act = b.dataset.ch;
      if (act === 'close') closeChat();
      else if (act === 'retry' && !c.conv.pending) askChat(c.conv);
      else if (act === 'chip') {
        if (sendQuestion(c.conv, b.textContent)) c.input.focus({ preventScroll: true });
      } else if (act === 'new') {
        const conv = c.conv;
        conv.seq++; // an answer still on its way is dropped
        conv.pending = false;
        conv.error = null;
        conv.messages = conv.messages.slice(0, 1);
        c.stick = true;
        syncChat();
        c.input.focus({ preventScroll: true });
      }
    });
    c.form.addEventListener('submit', (e) => {
      e.preventDefault();
      submit();
    });
    c.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        submit();
      }
    });
    c.input.addEventListener('input', syncComposer);
    c.thread.addEventListener('scroll', () => {
      const t = c.thread;
      c.stick = t.scrollHeight - t.scrollTop - t.clientHeight < 40;
    }, { passive: true });
    function submit() {
      if (c.send.disabled) return;
      if (sendQuestion(c.conv, c.input.value)) {
        c.input.value = '';
        c.conv.draft = '';
        syncComposer();
      }
    }

    if (window.visualViewport) {
      visualViewport.addEventListener('resize', fitChat);
      visualViewport.addEventListener('scroll', fitChat);
    }
    fitChat();
  }

  /* Keep the chat above the on-screen keyboard: iOS shrinks only the visual
     viewport, so a fixed panel's bottom would sit under the keys. */
  function fitChat() {
    if (!chat) return;
    const vv = window.visualViewport;
    const kb = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
    chat.el.style.setProperty('--kb', `${kb}px`);
    chat.el.style.setProperty('--vvh', `${Math.round(vv ? vv.height : window.innerHeight)}px`);
    chat.el.classList.toggle('kb', kb > 40);
  }

  function closeChat() {
    if (!chat) return;
    const c = chat;
    chat = null;
    c.conv.draft = c.input.value;
    if (window.visualViewport) {
      visualViewport.removeEventListener('resize', fitChat);
      visualViewport.removeEventListener('scroll', fitChat);
    }
    if (T && c.conv.slug === T.slug) holdPassage(c.conv.span);
    root.classList.remove('atlas-chat-open');
    if (c.el.contains(document.activeElement)) document.activeElement.blur();
    paintExplainMark();
    c.el.classList.add('out');
    c.el.setAttribute('aria-hidden', 'true');
    const gone = () => c.el.remove();
    if (reduceMQ.matches) gone();
    else {
      c.el.addEventListener('animationend', gone, { once: true });
      setTimeout(gone, 400);
    }
  }

  /* Bring the thread in line with the conversation: messages are only ever
     appended or cut from the end, so nodes are added and removed by id and
     what's already shown (and announced) stays put. */
  function syncChat({ answered = false } = {}) {
    const { conv, thread } = chat;
    const ids = new Set(conv.messages.map((m) => String(m.id)));
    for (const n of [...thread.children]) if (!n.classList.contains('ch-msg') || !ids.has(n.dataset.id)) n.remove();
    const shown = new Set([...thread.children].map((n) => n.dataset.id));
    for (const m of conv.messages) {
      if (shown.has(String(m.id))) continue;
      const n = document.createElement('div');
      n.className = `ch-msg ${m.role === 'user' ? 'ch-me' : 'ch-ai'}`;
      n.dataset.id = String(m.id);
      n.innerHTML = m.role === 'user' ? esc(m.text) : explainHtml(m.text);
      thread.appendChild(n);
    }
    const extra = (cls, html) => {
      const n = document.createElement('div');
      n.className = cls;
      n.innerHTML = html;
      thread.appendChild(n);
      return n;
    };
    if (conv.pending) {
      extra('ch-typing', '<span></span><span></span><span></span><b class="ch-sr">Answering…</b>');
    } else if (conv.error) {
      extra('ch-error', `<span>${esc(conv.error.msg)}</span>${conv.error.retry ? '<button type="button" data-ch="retry">Try again</button>' : ''}`);
    } else if (conv.messages.length === 1) {
      extra('ch-chips', CHAT_CHIPS.map((q) => `<button type="button" class="ch-chip" data-ch="chip">${esc(q)}</button>`).join(''));
    }
    if (chat.stick) {
      // A long answer starts at the question that asked it; a short one
      // just scrolls into view.
      const q = answered ? thread.querySelector('.ch-me:nth-last-child(2)') : null;
      const top = q && thread.scrollHeight - q.offsetTop > thread.clientHeight ? q.offsetTop - 12 : thread.scrollHeight;
      thread.scrollTop = top;
    }
    syncComposer();
  }

  function syncComposer() {
    if (!chat) return;
    const { input, send, count, newBtn, conv } = chat;
    const v = input.value;
    send.disabled = !v.trim() || conv.pending || v.trim().length > CHAT_MAX_Q;
    const n = v.trim().length;
    count.textContent = n > CHAT_MAX_Q - 200 ? `${n.toLocaleString()} / ${CHAT_MAX_Q.toLocaleString()}` : '';
    count.classList.toggle('over', n > CHAT_MAX_Q);
    newBtn.hidden = conv.messages.length < 2 && !conv.pending && !conv.error;
    // 1–5 rows, then it scrolls.
    input.style.height = 'auto';
    const max = parseFloat(getComputedStyle(input).lineHeight) * 5 + 12;
    input.style.height = `${Math.min(input.scrollHeight, max)}px`;
    input.style.overflowY = input.scrollHeight > max ? 'auto' : 'hidden';
  }

  /* Esc closes the chat — the explanation card first, if one is open on top
     (the app's own Esc handler closes that). Capture phase: the app ignores
     keys typed into a text field, and the composer is one. */
  document.addEventListener(
    'keydown',
    (e) => {
      if (!chat || e.key !== 'Escape' || e.defaultPrevented) return;
      const inChat = chat.el.contains(e.target);
      const pop = document.getElementById('atlas-popover');
      if (!inChat && (menu || Atlas.searchOpen() || (pop && !pop.hidden))) return;
      e.preventDefault();
      closeChat();
    },
    true
  );

  /* ---------- jumping to a mark (from the Library or search) ---------- */

  function jumpToMark(id) {
    const span = T.recs.has(id) && T.res.get(id);
    if (!span) return;
    const rect = rangeOf(span[0], span[1]).getBoundingClientRect();
    if (HAS_HIGHLIGHTS) {
      CSS.highlights.set('atlas-hl-flash', new Highlight(rangeOf(span[0], span[1])));
      setTimeout(() => HAS_HIGHLIGHTS && CSS.highlights.delete('atlas-hl-flash'), 1600);
    }
    window.scrollTo(0, Math.max(0, rect.top + window.scrollY - window.innerHeight * 0.3));
  }

  /* ---------- the dock: Highlighter ---------- */

  const ICONS = {
    highlighter: '<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>',
    eraser: '<path d="m7 21-4.3-4.3a1 1 0 0 1 0-1.4l10-10a1 1 0 0 1 1.4 0l5.6 5.6a1 1 0 0 1 0 1.4L13 19"/><path d="M22 21H7M5 11l9 9"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    sparkle: '<path d="M11 3.5 12.6 8a2.4 2.4 0 0 0 1.4 1.4l4.5 1.6-4.5 1.6a2.4 2.4 0 0 0-1.4 1.4L11 18.5 9.4 14A2.4 2.4 0 0 0 8 12.6L3.5 11 8 9.4A2.4 2.4 0 0 0 9.4 8Z"/><path d="M18.5 15.5v5M16 18h5"/>',
    close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    send: '<path d="M12 19V5.5M6 11l6-6 6 6"/>',
  };
  function svgIcon(name, size = 20) {
    return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  }

  const dock = document.createElement('div');
  dock.id = 'atlas-dock';
  dock.setAttribute('data-atlas-ui', '');
  dock.hidden = true;
  document.body.appendChild(dock);

  function syncDock() {
    dock.hidden = !T;
    if (!T) return;
    dock.className = `${tool.hl ? 'hl-on' : ''} ${tool.hl && hlErase ? 'hl-erasing' : ''}`.trim();
    dock.innerHTML = `
      ${
        tool.hl
          ? `<div class="dock-colors" role="group" aria-label="Highlighter colour">${HL.map((c) => `<button type="button" class="swatch hl-${c}${!hlErase && tool.hlColor === c ? ' on' : ''}" data-dock="color" data-v="${c}" aria-label="${c} highlighter"></button>`).join('')}
          <button type="button" class="dock-erase" data-dock="unhl" aria-pressed="${hlErase}" aria-label="Remove highlights" title="Remove highlights">${svgIcon('eraser', 17)}</button></div>`
          : ''
      }
      <button type="button" class="dock-btn dock-hl hl-${esc(tool.hlColor)}" data-dock="hl" aria-pressed="${tool.hl}" aria-label="Highlighter" title="Highlighter (H)">${svgIcon('highlighter', 21)}</button>`;
  }

  function setHighlighter(on) {
    tool.hl = !!on;
    if (!tool.hl) hlErase = false;
    saveTool();
    syncDock();
    if (tool.hl) Atlas.toast('Highlighter on — swipe the Pencil over text. Tap a highlight to change or remove it.', { ms: 2600 });
  }

  function setHighlightEraser(on) {
    hlErase = !!on;
    if (hlErase && !tool.hl) tool.hl = true;
    saveTool();
    syncDock();
    if (hlErase) Atlas.toast('Swipe or tap the Pencil over a highlight to remove it.', { ms: 2200 });
  }

  dock.addEventListener('click', (e) => {
    const b = e.target.closest('[data-dock]');
    if (!b) return;
    if (b.dataset.dock === 'hl') setHighlighter(!tool.hl);
    else if (b.dataset.dock === 'unhl') setHighlightEraser(!hlErase);
    else if (b.dataset.dock === 'color') {
      tool.hlColor = b.dataset.v;
      hlErase = false;
      saveTool();
      syncDock();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (!T || Atlas.searchOpen() || (e.target.closest && e.target.closest('input, textarea, select'))) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'h') setHighlighter(!tool.hl);
    else if (e.key === 'e') setHighlightEraser(!hlErase);
    else if (e.key === 'Escape') pendingReplace = null;
  });

  /* ---------- touch diagnostics ---------- */

  let diagEl = null;
  const diagLines = [];
  function diag(e) {
    if (!tool.diag) return;
    if (!diagEl) {
      diagEl = document.createElement('div');
      diagEl.id = 'atlas-diag';
      diagEl.setAttribute('data-atlas-ui', '');
      document.body.appendChild(diagEl);
    }
    const t = e.changedTouches ? e.changedTouches[0] : null;
    const who = t ? `${t.touchType || 'touch'} r=${(t.radiusX || 0).toFixed(1)}` : `${e.pointerType} p=${(e.pressure || 0).toFixed(2)}`;
    const target =
      e.target && e.target.nodeType === 1
        ? `${e.target.tagName.toLowerCase()}${e.target.className && typeof e.target.className === 'string' ? '.' + e.target.className.split(' ')[0] : ''}`
        : '';
    diagLines.push(`${new Date().toTimeString().slice(3, 8)} ${e.type.padEnd(12)} ${who.padEnd(14)} ${target}${e.defaultPrevented ? ' · held' : ''}${gesture ? ` · ${gesture.type}` : ''}`);
    while (diagLines.length > 9) diagLines.shift();
    diagEl.textContent = diagLines.join('\n');
  }
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'touchcancel']) {
    window.addEventListener(type, (e) => setTimeout(() => diag(e), 0), { passive: true, capture: true });
  }
  function setDiag(on) {
    tool.diag = !!on;
    saveTool();
    if (!on && diagEl) {
      diagEl.remove();
      diagEl = null;
      diagLines.length = 0;
    }
  }

  /* ---------- Settings → Pencil ---------- */

  async function paintPencilSettings() {
    const slot = view.querySelector('[data-slot="pencil"]');
    if (!slot) return;
    const recs = await Store.all().catch(() => []);
    const highlights = recs.filter((r) => r.kind === 'highlight' && !r.deleted).length;
    const toggle = (key, on) => `<button type="button" class="btn small" data-pencil="${key}" aria-pressed="${on}">${on ? 'On' : 'Off'}</button>`;
    slot.innerHTML = `<section class="block"><h2>Pencil</h2>
      <div class="list">
        <div class="set-row"><div><b>Highlighter</b><small>Turn it on with the highlighter icon at the bottom right of a topic, then swipe the Pencil over text. To remove one, pick the eraser next to the colours and swipe over it, or tap the highlight and choose Remove. Your finger always scrolls; select text with a finger to highlight it any time.</small></div></div>
        <div class="set-row"><div><b>Touch diagnostics</b><small>Shows what this device reports for each touch — handy if something feels unresponsive.</small></div>${toggle('diag', tool.diag)}</div>
        <div class="set-row"><div><b>On this device</b><small>${highlights} highlight${highlights === 1 ? '' : 's'}. Deleted highlights can be restored from the Library for ${KEEP_DELETED_DAYS} days.</small></div></div>
      </div></section>`;
  }

  view.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pencil]');
    if (!b) return;
    if (b.dataset.pencil === 'diag') {
      setDiag(!tool.diag);
      paintPencilSettings();
    }
  });

  /* ---------- Library → Annotations ---------- */

  let libFilter = 'all';

  async function paintLibrary() {
    const slot = view.querySelector('[data-slot="annotations"]');
    if (!slot) return;
    const recs = (await Store.all().catch(() => [])).filter((r) => r.kind === 'highlight');
    const active = recs.filter((r) => !r.deleted);
    const cutoff = now() - KEEP_DELETED_DAYS * 864e5;
    const trash = recs.filter((r) => r.deleted && r.data && r.data.del > cutoff && !r.data.compacted && !r.data.migrated);

    const byTopic = new Map();
    for (const r of active) {
      if (!byTopic.has(r.topic)) byTopic.set(r.topic, []);
      byTopic.get(r.topic).push(r);
    }
    const order = (slug) => {
      const t = Atlas.topic(slug);
      return t ? t.i : 1e9;
    };
    const pass = (h) =>
      libFilter === 'all' || (libFilter === 'notes' && (h.data.n || '').trim()) || (HL.includes(libFilter) && h.data.c === libFilter);

    const sections = [...byTopic.keys()]
      .sort((a, b) => order(a) - order(b))
      .map((slug) => {
        const t = Atlas.topic(slug);
        const list = byTopic.get(slug);
        const hs = list.filter((r) => r.data.a && pass(r)).sort((a, b) => (a.data.a.s || 0) - (b.data.a.s || 0));
        if (!hs.length) return '';
        const s = t ? Atlas.section(t.section) : null;
        const href = t ? Atlas.topicHref(t) : '#/';
        const rows = hs
          .map(
            (h) => `<a class="ann-row" href="${href}" data-mark="${h.id}"><span class="ann-bar hl-${esc(h.data.c)}"></span>
              <span class="ann-body"><span class="ann-quote">${esc(h.data.a.q)}</span>${h.data.n ? `<span class="ann-note">${esc(h.data.n)}</span>` : ''}</span></a>`
          )
          .join('');
        return `<div class="ann-topic" style="--a:${s ? s.accent : 'var(--text-dim)'}">
          <div class="ann-head">${t ? `<a href="${href}">${esc(t.title)}</a><small>${esc(s.title)}</small>` : `<b>From a removed topic</b><small>${esc(slug)}</small>`}</div>
          ${rows}</div>`;
      })
      .filter(Boolean)
      .join('');

    const trashRows = trash
      .sort((a, b) => b.data.del - a.data.del)
      .slice(0, 40)
      .map((r) => {
        const t = Atlas.topic(r.topic);
        return `<div class="set-row"><div><b>“${esc((r.data.a && r.data.a.q ? r.data.a.q : '').slice(0, 90))}”</b><small>${t ? esc(t.title) : esc(r.topic)} · deleted ${Atlas.fmtDate(r.data.del)}</small></div>
          <button type="button" class="btn small" data-restore="${esc(r.id)}">Restore</button></div>`;
      })
      .join('');
    slot._trash = new Map(trash.map((r) => [r.id, r]));

    const chips = [['all', 'All'], ...HL.map((c) => [c, c[0].toUpperCase() + c.slice(1)]), ['notes', 'With notes']]
      .map(([k, l]) => `<button type="button" class="chip${libFilter === k ? ' on' : ''}" data-ann-filter="${k}">${HL.includes(k) ? `<span class="dot hl-${k}"></span>` : ''}${l}</button>`)
      .join('');

    slot.innerHTML = `<section class="block"><h2>Annotations</h2>
        ${active.length ? `<div class="chips ann-filters">${chips}</div>${sections || '<div class="empty">Nothing matches this filter.</div>'}` : '<div class="empty">Highlights you make on topics collect here. Open a topic and use the highlighter at the bottom right.</div>'}
      </section>
      ${trashRows ? `<section class="block"><h2>Recently deleted</h2><div class="list">${trashRows}</div></section>` : ''}`;
  }

  view.addEventListener('click', async (e) => {
    const f = e.target.closest('[data-ann-filter]');
    if (f) {
      libFilter = f.dataset.annFilter;
      paintLibrary();
      return;
    }
    const r = e.target.closest('[data-restore]');
    if (r) {
      const slot = view.querySelector('[data-slot="annotations"]');
      const rec = slot && slot._trash && slot._trash.get(r.dataset.restore);
      if (!rec) return;
      await Store.put([restored(rec)]);
      Atlas.toast('Restored.');
      paintLibrary();
    }
  });

  /* ---------- search over your highlights ---------- */

  let searchCache = [];
  let cacheTimer = 0;
  function refreshSearchCache() {
    clearTimeout(cacheTimer);
    cacheTimer = setTimeout(async () => {
      try {
        const all = await Store.all();
        searchCache = all
          .filter((r) => !r.deleted && Atlas.topic(r.topic) && r.kind === 'highlight' && r.data && r.data.a)
          .map((r) => ({ r, hay: `${r.data.a.q} ${r.data.n || ''}`.toLowerCase() }));
      } catch {
        searchCache = [];
      }
    }, 150);
  }
  refreshSearchCache();

  Atlas.searchProviders.push((q, tokens) =>
    searchCache
      .filter((x) => tokens.every((t) => x.hay.includes(t)))
      .map(({ r }) => {
        const t = Atlas.topic(r.topic);
        const s = Atlas.section(t.section);
        return {
          href: Atlas.topicHref(t),
          mark: r.id,
          title: t.title,
          kicker: `${r.data.n ? 'Your note' : 'Your highlight'} · ${s.title}`,
          accent: s.accent,
          snippet: `<span class="hl-inline hl-${esc(r.data.c)}">${esc(r.data.a.q.slice(0, 180))}</span>${r.data.n ? ` — ${esc(r.data.n.slice(0, 140))}` : ''}`,
        };
      })
  );

  /* ---------- export / import ---------- */

  Atlas.exporters.push(async () => ({ annotations: (await Store.all()).filter((r) => MARK_KINDS.has(r.kind)) }));
  Atlas.importers.push(async (d) => {
    const list = Array.isArray(d.annotations) ? d.annotations : [];
    const valid = list.filter((r) => r && typeof r.id === 'string' && MARK_KINDS.has(r.kind) && typeof r.clock === 'string');
    if (valid.length) await Store.applyRemote(valid, { queue: true });
  });

  /* ---------- start ---------- */

  window.AtlasInk = {
    // for diagnostics and tests
    state: () => ({ gesture: gesture ? gesture.type : null, hl: tool.hl, hlErase, topic: T ? T.slug : null }),
    setHighlighter,
    setHighlightEraser,
  };

  Store.compact(KEEP_DELETED_DAYS).catch(() => {});
  syncDock();
})();
