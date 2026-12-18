# SysDesign Atlas · System design and AI infrastructure

[Browse the curriculum](https://sysdesign-atlas.vercel.app/learn) · [Distributed systems](https://sysdesign-atlas.vercel.app/learn/distributed) · [AI infrastructure](https://sysdesign-atlas.vercel.app/learn/ai-infra) · [Guided builds](https://sysdesign-atlas.vercel.app/learn/builds)

Why does latency rise before a server reaches full utilisation? How much GPU memory does inference need? SysDesign Atlas teaches system design through worked calculations, linked prerequisites and primary sources.

Start with queues and hardware limits, then follow the distributed systems track into replication and storage or the AI track into training and inference. Guided builds show how designs change as demand grows.

## Run it

```bash
npm install
npm run db:deploy    # creates dev.db and seeds it
npm run dev          # http://localhost:4321
```

Other scripts:

```bash
npm run check        # content integrity: links, prereqs, frontmatter, callouts, viz specs
npm run build        # check + prisma generate + next build
npm start            # serve the production build
```

## Your plan

**Today** (`/plan`, in the top bar when signed in) is each reader's own plan. They pick what
they're preparing for (a preset or any set of sections, with single topics left out if they like),
minutes a day, days off and an optional finish-by date. Topics already finished are left out, and
reading estimates are scaled to the reader's measured pace once they've timed three topics.

Each day takes, first, whatever the previous study day held and didn't get finished, then the next
topics in the queue (prerequisites first) while the day stays within budget. A skipped topic, or one
read halfway, is at the top of the next day's list and the rest of the plan shifts back a day; a day
missed entirely hands the same list on, so missed work never piles up. The page shows today only:
one *Now* topic, the rest of today under it, and a one-click fix when the finish date slips past the
target. *Calendar* shows how each past day went (finished, partly done, missed), today, and where the
rest of the plan falls. On a topic that's on today's list, a strip at the end points to the plan's
next topic; the dashboard has a Today card.

The scheduler is `lib/study-plan.ts` — pure, like `lib/prep.ts`, and replayed from the plan's first
day using when each topic was actually finished. Settings are kept as versions, each in force from
the day it was saved, so a change reshapes today and the future without rewriting past days. The
plan is one sync record (kind `plan`), read and written through `/api/plan`.

## Offline iPad edition

A static, installable copy of the whole curriculum that works with no connection — built for an
iPad (sized for the 11" iPad Air, fluid everywhere else). It is generated from the same markdown
and renderer as the site, so content never drifts.

```bash
npm run ipad         # build into public/ipad/ and preview at http://localhost:4322/ipad/
```

`npm run build` produces it too, so every deploy serves it at **`/ipad`**. To install: open that
URL in Safari on the iPad → Share → **Add to Home Screen** → open it once while online and wait
for *Available offline* in the sidebar. After that it runs fully offline — reading, search, progress,
bookmarks and notes are all on-device. Content updates download in the background next time it's
online.

**Highlighter.** On any topic, the highlighter sits at the bottom right: turn it on and swipe the
Pencil over text to highlight it (swipes that miss the text do nothing), or select text with a
finger. With the highlighter on, the eraser beside its colours removes any highlight the Pencil
swipes or taps; tapping a highlight also opens a menu with colours, a note, and *Remove*. The app
only takes over a touch when the Pencil lands on text with the highlighter on — fingers always
scroll. Highlights are anchored to the words and re-found after topic edits.

**Tracking.** The app remembers the paragraph you stopped at, which sections you actually read
(time at the reading line), daily reading time, a streak with an optional weekly rest day, a review
schedule driven by your Shaky / Okay / Solid ratings, and a track goal with a daily pace. Home shows
the highlights of it; the Progress page shows the rest.

**Plan.** The HLD and LLD tabs of the switch-prep tracker workbook (plus its HLD mocks), laid out
day by day: Home shows today's list, the Plan page shows what spilled over and when it gets caught
up (auto: the shortest of 3 days / 1 week / 2 weeks that keeps days under 2½ hours, else a re-plan to
the last day), the next six days, the sheet's nine weeks, and a revisit / stuck / partial check.
Each item opens a sheet with status, revisit, a timer, notes, moving it to another day, and the Atlas
topics that teach it; CSV export puts your progress back in the tracker's columns. The website
dashboard shows the same plan, once you've started it, and can tick items off. The plan is `lib/prep-plan.json`, made by
`python3 scripts/prep/import-tracker.py <workbook.xlsx>` (re-run it when the sheet changes); the
scheduler is `lib/prep.ts`, which the iPad build transpiles so both sides schedule identically.

**Sync.** Settings → Sync & backup signs the iPad in with a normal Atlas account. Marks, progress,
bookmarks, notes, tracking and the plan upload whenever the app is open and online; the website shows the same
progress, and iPad reading time feeds the website's activity heatmap. The server side is `lib/ipad-sync.ts` with `/api/ipad/session` and `/api/ipad/sync`;
signed-in iPads are listed (and revocable) on `/account`. The sync tables (`DeviceToken`,
`SyncRecord`, `SyncState`) need `npx prisma db push` once per database.

Sources: `ipad/` (shell, styles, `app.js`, `store.js`, `track.js`, `plan.js`, `sync.js`,
`annotate.js`, service worker, icons), `lib/prep.ts` + `lib/prep-plan.json`, and
`scripts/ipad/build.mjs`.

## macOS app

On a Mac with the Xcode Command Line Tools, run `npm run build:mac` after installing the project
dependencies. Open `dist/macos/SysDesign Atlas.dmg` and drag the app into Applications. The universal
build supports Apple silicon and Intel Macs running macOS 13 or later. It is signed for local use.

The app bundles the curriculum, search, and review cards for offline use from the first launch.
Use the same Atlas account on the website and under **Settings → Sync & backup** on each device.
The Mac checks the website for new lessons on launch and periodically while online. Choose
**Reload** to use a downloaded curriculum immediately, or reopen the app later.

## Deployment

Live at <https://sysdesign-atlas.vercel.app> — Vercel (Next.js) with Neon Postgres.
Every push to `main` auto-deploys to production; branches get preview URLs.

Full walkthrough, including the Fly.io + SQLite alternative, in
[`DEPLOY.md`](DEPLOY.md). Running the app — stack, accounts, the admin console,
Docker and Kubernetes — is documented in [`DEVELOPMENT.md`](DEVELOPMENT.md).

## The curriculum

Topics live in `content/<NN-section>/<NN-slug>.md` and are grouped into four tiers.

| Group | Track | Covers |
|---|---|---|
| **Core Systems** | Orientation | What this covers, how the tracks depend on each other, how to study |
| | Foundations | Scalability, hardware limits, latency & tail, queueing theory, networking, concurrency, CAP/PACELC, consistency, availability math, estimation, failure modes |
| | Building Blocks | Load balancing, caching, CDN, SQL vs NoSQL, indexing, replication, sharding, consistent hashing, queues, rate limiting, realtime, search, IDs, Bloom filters, gateways, object storage, pub/sub, geospatial, locks |
| | Distributed Systems | Consensus, quorums, idempotency, sagas & 2PC, clocks, leader election, CRDTs, backpressure, gossip, multi-region, verification |
| | Data & Storage | Storage engines, durability & the WAL, transactions & MVCC, query execution, CDC & outbox, stream processing, columnar/OLAP, lakehouse |
| **AI Systems** | AI Foundations | Tokenization, the transformer as a system, attention & the KV cache, inference arithmetic, context windows, quantization, MoE, decoding, embeddings, fine-tuning |
| | AI Infrastructure | GPUs, interconnects & collectives, data/model parallelism, training at scale, data pipelines, inference engines, KV cache management, cluster scheduling, cost models, deployment, observability |
| | Applied AI Systems | Vector search & databases, retrieval architecture, context engineering, agent architecture & infrastructure, structured output, evaluation, guardrails, ML platform, ranking, realtime AI |
| **Applied Design** | Case Studies | Finished end-to-end designs |
| | Guided Builds | The same systems constructed phase by phase, each transition triggered by a concrete number |
| | Low-Level Design | Objects, SOLID, patterns, concurrency, and worked LLD problems — an SDE-2 revision track with a compressed HLD refresher |
| **Appendix** | Interviews | Optional: the framework, rubrics, mock transcript, question bank |

## Authoring content

Each file opens with frontmatter:

```markdown
---
title: Design a URL Shortener
summary: One-line description shown on cards and in search.
difficulty: Easy | Medium | Hard
tags: [case-study, ids, cache]
prereqs: [back-of-envelope, caching, unique-id-generation]
level: 3          # guided builds only — position on the 1–6 ladder
unlocks: What you can do after this.
---
```

`prereqs` are topic slugs (the filename minus its number prefix). They are advisory: the reader sees a readiness banner, never a lock. `npm run check` fails the build if a prereq points at a topic that doesn't exist or introduces a cycle.

Section order comes from the directory number prefix; topic order from the file number prefix. Both are stripped from the URL, so renumbering never breaks a link or a saved progress row. Sections themselves — title, URL slug, group, accent colour, icon — are declared in `lib/content.ts`.

Beyond standard Markdown the renderer supports:

- ` ```diagram ` — ASCII architecture diagrams with glyph-level syntax colouring
- ` ```viz ` — a JSON spec rendered to animated SVG (`flow`, `stack`, `axes`, `ring`, `fanout`, `compare`, `steps`); see `lib/viz.ts`
- `:::kind … :::` callouts — `note`, `tip`, `warn`, `trap`, `math`, `goat`, `interview`, plus `derive` (show the arithmetic), `paper` (cite the primary source), and `exercise` (make the reader do something)
- Cross-links written as `../<section-dir>/<slug>.html`, rewritten to real routes at render time

## Layout

```
app/          Next.js routes (learn, path, practice, dashboard, auth, billing, admin)
components/   UI
content/      the curriculum — markdown, one file per topic
lib/
  content.ts    sections, topic loading, prereq resolution
  markdown.ts   renderer: callouts, diagrams, link rewriting
  viz.ts        JSON → SVG figures
prisma/       schema + seed (progress, notes, bookmarks, accounts)
scripts/
  check-content.mjs
k8s/          deployment manifests
```

## A note on the content

Everything here is written from scratch. Systems knowledge is public — it lives in papers, engineering blogs, and conference talks — so nothing needed to be copied. What's scarce is a coherent path through it, which is what this is trying to be.

The AI tracks move faster than anything else here. Architectural principles (batching to amortise a fixed cost, caching to avoid recomputation, queueing to smooth load) are stable; specific figures for model sizes, GPU memory, and throughput are illustrative of the shape of the problem rather than current fact. Verify anything you plan to state as a precise number.
