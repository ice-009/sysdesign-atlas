---
title: How a Query Actually Runs
summary: Parser to plan to execution — join algorithms, cost models, why the optimizer picks the wrong plan, and what "vectorized execution" buys you.
difficulty: Hard
scope: Core
tags: [data, query, optimizer, joins]
prereqs: [indexing, storage-engines]
unlocks: Reading an EXPLAIN plan and knowing which part is the problem.
---

:::predict Guess first
1. The same query on the same data can run in 200 ms or 40 minutes. What could differ between the two runs?
2. The optimizer estimates that a filter returns 10 rows; it actually returns 2 million. Which join strategy suffers?
3. Why might processing rows in batches of 1,000 be much faster than one at a time, even doing the same work?
:::

## From text to results

SQL is declarative: you state what you want, not how to get it. Everything between the string you send and the rows you receive is the database deciding *how*, and that decision can vary the runtime by four orders of magnitude on identical data.

```viz
{
  "type": "steps",
  "caption": "Only the last stage touches data. The third stage decides everything.",
  "steps": [
    { "label": "Parse", "sub": "SQL text → syntax tree", "accent": "#38bdf8" },
    { "label": "Bind", "sub": "resolve names, types, permissions", "accent": "#22d3ee" },
    { "label": "Rewrite", "sub": "views, subquery flattening, predicate pushdown", "accent": "#4ade80" },
    { "label": "Optimize", "sub": "enumerate plans, estimate cost, pick one", "accent": "#a78bfa" },
    { "label": "Execute", "sub": "run the operator tree", "accent": "#fbbf24" }
  ]
}
```

The rewrite stage turns the query into an equivalent but easier one. Two examples: **subquery flattening** turns a nested `WHERE id IN (SELECT ...)` into an ordinary join, and **predicate pushdown** moves a `WHERE` filter as close to the table scan as possible, so rows are thrown away early instead of being carried through joins first.

The optimizer is where the interesting failures happen, and it fails for one structural reason: **it is guessing.** It cannot know how many rows your `WHERE` clause will actually match without running it, so it estimates from statistics it collected earlier — roughly, "how many distinct values does this column have, and how are they spread out". When the estimate is wrong, the plan is wrong, and the plan being wrong is what a "mysteriously slow query" almost always is.

## The operator tree

A plan is a tree of operators, each pulling rows from its children. The classic model — **Volcano/iterator** — gives every operator a `next()` method that returns one row.

```diagram
   SELECT u.name, count(*)
   FROM users u JOIN orders o ON o.user_id = u.id
   WHERE u.country = 'IN' AND o.created_at > '2026-01-01'
   GROUP BY u.name

        ┌─────────────────────┐
        │  HashAggregate      │  group by u.name
        └──────────┬──────────┘
        ┌──────────┴──────────┐
        │  Hash Join          │  o.user_id = u.id
        └────┬───────────┬────┘
             │           │
   ┌─────────┴──┐   ┌────┴────────────┐
   │ Index Scan │   │ Seq Scan        │
   │ users      │   │ orders          │
   │ country=IN │   │ created_at > .. │
   └────────────┘   └─────────────────┘

   Rows flow UP. Each operator pulls from its children on demand.
```

Reading a plan is reading this tree from the leaves inward: what is scanned, how it's filtered, how the intermediate results are combined, and how many rows the optimizer *thought* would flow along each edge versus how many actually did.

## The three join algorithms

Nearly every join in every relational database is one of three, and knowing which one is appropriate is most of query tuning.

Two terms first. In a nested loop, the **outer side** is the table you loop over, and the **inner side** is the one you search once per outer row. In a hash join, the **build side** is the table loaded into an in-memory hash table; the other side is then streamed past it.

| Algorithm | Cost | Best when | Fails when |
|---|---|---|---|
| **Nested loop** | O(N × M), or O(N × log M) with an index | Outer side is tiny; inner side is indexed | Outer side is large — the classic 10,000× blowup |
| **Hash join** | O(N + M), needs memory for the build side | Large unsorted inputs, equality predicate | Build side doesn't fit memory → spills to disk |
| **Merge join** | O(N + M), but requires sorted inputs | Inputs already sorted (index order, or previously sorted) | Sorting first costs O(N log N) |

```diagram
   NESTED LOOP                  HASH JOIN                MERGE JOIN

   for each row in A:           build hash table on B    both inputs sorted
     look up matches in B         (smaller side)         walk two cursors
                                for each row in A:         in lockstep
   → great if A has 10 rows       probe the table
     and B is indexed                                    → zero memory
   → catastrophic if A has      → one pass over each     → free if the inputs
     10M rows                     side, but B must         arrive sorted
                                  fit in memory
```

**The classic production incident:** statistics say a filter returns 10 rows, so the optimizer picks a nested loop. Reality is 2 million rows. The plan does 2 million index lookups instead of one hash build, and a query that should take 200 ms takes 40 minutes. Nothing changed except the data distribution.

:::goat Why plans go bad without any code changing
Three causes, in order of frequency:

1. **Stale statistics.** The table grew or the distribution shifted and `ANALYZE` hasn't run. The optimizer is planning against last month's data.
2. **Correlated predicates.** `WHERE city = 'Mumbai' AND country = 'India'` — the optimizer multiplies the two selectivities (the fraction of rows each filter keeps) as if they were independent, estimating maybe 0.001 × 0.02 of the table. In reality the second predicate adds nothing once the first is applied, so the true count is ~1000× higher than estimated. Multi-column statistics or extended statistics objects fix this; most databases don't create them by default.
3. **Parameter sniffing.** Databases cache plans for repeated queries such as `WHERE country = ?`, using the first value they see to pick the plan. The plan was built for `country = 'MT'` (200 rows, so a nested loop looked fine) and cached, then reused for `country = 'IN'` (40 million rows). Same query text, wildly wrong plan.

Naming *which* of these you'd check, and in what order, is the difference between "I'd look at the query plan" and knowing what you're looking for.
:::

## Cardinality estimation, and why it's hard

Everything hinges on one number per operator: **how many rows will come out of this?** Get it right and the plan is usually right. Get it wrong and it compounds up the tree.

Estimation works from statistics gathered by sampling:

- **Histograms** — the value distribution of a column, in buckets. Answers "how many rows have `age > 40`?"
- **Distinct counts (NDV, "number of distinct values")** — how many unique values. Drives join size estimates: if `orders` has 1M rows and 100K distinct `user_id`s, the optimizer assumes each user matches about 10 orders.
- **Most-common-values lists** — explicit counts for skewed values, so a value that's 30% of the table isn't averaged away.
- **Correlation** — how well the physical row order on disk matches the index order. If they match, the rows an index scan wants sit next to each other (sequential I/O); if not, each row is somewhere else on disk (random I/O).

:::derive How estimation errors compound
```
   Three-way join, each join estimated 2× too low:

     Join 1:  estimate 1,000     actual 2,000     (2× off)
     Join 2:  estimate 10,000    actual 40,000    (4× off)
     Join 3:  estimate 100,000   actual 800,000   (8× off)

   Errors MULTIPLY as they propagate up the tree.

   → Deep join trees are where optimizers fail worst, and
     why hand-written queries with 12 joins are risky even
     when each individual estimate is "close enough".
```
:::

This is a fundamental limitation, not an implementation gap. It's why some systems now use **adaptive execution**: start executing, count the rows actually produced, and re-plan the remainder if reality diverges from the estimate. Spark's AQE and modern SQL Server both do this.

:::trap "The optimizer will figure it out"
Optimizers are excellent at plans with 2–4 tables and increasingly unreliable past 8–10. Two reasons. The number of possible join orders grows factorially — 4 tables have 24 orders, 10 tables have over 3.6 million — so the optimizer can't try them all and starts taking shortcuts. And the estimation errors compound, as shown above.

Practical consequences: prefer a few well-shaped queries to one enormous one; materialise intermediate results (save them to a temporary table, so the next step plans against real row counts) when a join tree gets deep; and check `EXPLAIN ANALYZE` for the ratio of estimated to actual rows — a ratio above ~10× at any node is the thing to fix, and fixing it usually means better statistics rather than a query rewrite.
:::

## Reading EXPLAIN properly

`EXPLAIN` asks the database what it *intends* to do. `EXPLAIN ANALYZE` actually runs the query and reports what happened — including the real row counts next to the estimated ones, which is the comparison that finds the problem. It's the only version worth looking at.

What to look for, in order:

1. **Estimated vs actual rows** at every node. This is the single highest-value signal. A 1000× discrepancy tells you the optimizer was working from bad information, and everything above that node is consequently wrong.
2. **The most expensive node**, not the top one. Time is reported cumulatively in most systems; you want the node where it was actually spent.
3. **Sequential scan on a large table** where you expected an index. Usually means the index is unusable — a function applied to the column (`WHERE lower(email) = ...` can't use an index on `email`), a type mismatch, a leading wildcard (`LIKE '%son'` — the index is sorted by the *start* of the string), or the optimizer correctly deciding the index isn't selective enough (the filter matches so much of the table that reading it all is cheaper).
4. **Spills to disk.** "Sort Method: external merge, Disk: 480MB" means `work_mem` was too small and the sort went to disk — often a 10–100× penalty for a config value.
5. **Nested loop with a large outer side.** The blowup described above.
6. **Rows removed by filter.** If a scan reads 10M rows and filters out 9.99M, you needed a different index.

## Vectorized execution

The Volcano model's `next()`-per-row design has an overhead problem. For every single row, each operator has to call its child's `next()` through a generic interface (the CPU can't know in advance which code will run), check what kind of operator it is, and load that operator's bookkeeping — all to process one value. That fixed cost per row can be bigger than the actual work, like adding two numbers.

```diagram
   ROW-AT-A-TIME (Volcano)         VECTORIZED (batch-at-a-time)

   for each row:                   for each batch of ~1,024 rows:
     next() → virtual call           process the whole batch
     branch on operator type         in a tight loop
     process 1 value

   ~50-200 ns of overhead          overhead amortised over 1,024 rows
   per row per operator            → ~1-5 ns per row
                                   → the loop vectorizes to SIMD
                                   → branch predictor actually works
                                   → data stays in L1/L2
```

The three arrows on the right are what "a loop the CPU can optimise" means. **SIMD** instructions process 4–16 values in one instruction. The **branch predictor** (the CPU's guess about which way an `if` goes) is almost always right when it's the same loop over and over. And a batch is small enough to stay in the fastest **L1/L2 caches**, so the CPU isn't waiting on main memory.

The gain is 10–100× on analytical scans. It comes entirely from spreading the fixed per-call cost of walking the operator tree (the "interpreter overhead" — the engine is effectively interpreting the plan) over 1,024 rows instead of one, and giving the CPU that kind of loop. Combined with a [columnar layout](olap-columnar.html) — where a batch is a contiguous run of one column's values — it's the reason modern analytical engines (DuckDB, ClickHouse, Velox, Photon) are so much faster than traditional row engines on the same hardware.

**The other approach is compilation:** generate machine code for the specific query, eliminating the interpreter entirely. Faster still for long queries, but it pays a compile cost per query, so systems typically compile only when the query is expected to run long enough to earn it.

:::goat Where the two models each belong
Vectorized execution is a win for **analytical** queries that touch millions of rows, because the overhead being amortised is per-row.

For an **OLTP** point lookup returning one row, batching does nothing — there's nothing to amortise, and the added machinery is pure cost. This is a large part of why OLTP and OLAP engines remain architecturally distinct rather than converging: they're optimising fundamentally different quantities.
:::

## Exercise

:::exercise Predict, then explain
Take any table you have with a few million rows and:

1. Run `EXPLAIN ANALYZE` on a query with a selective `WHERE` and one join. Before reading it, predict the join algorithm and the row counts. How close were you?
2. Add a second, *correlated* predicate (two columns that imply each other). Compare estimated to actual rows. How far off is the optimizer, and why?
3. Force the wrong join algorithm (`SET enable_hashjoin = off` in Postgres, or a hint elsewhere). By how much does the runtime change? Does the ratio match what the cost model predicted?
4. Reduce `work_mem` until the sort spills to disk. Measure the difference. Was it 10× or 100×?
:::

:::paper Sources
*Access Path Selection in a Relational Database Management System* (Selinger et al., 1979) invented cost-based optimization and is still the structure every optimizer uses.

*Volcano — An Extensible and Parallel Query Evaluation System* (Graefe, 1994) is the iterator model. *MonetDB/X100: Hyper-Pipelining Query Execution* (Boncz et al., CIDR 2005) is where vectorized execution comes from.

*How Good Are Query Optimizers, Really?* (Leis et al., VLDB 2015) is the empirical demolition of cardinality estimation and the best single paper on why plans go wrong.
:::

## Check yourself

```recall
Q: Why do query plans go wrong?
A: The optimizer must guess how many rows each step produces from statistics collected earlier. A bad estimate gives a bad plan — and that is what most "mysteriously slow queries" are.

Q: When is each join algorithm right?
A: Nested loop: tiny outer side, indexed inner side. Hash join: large unsorted inputs joined on equality, with the smaller side fitting in memory. Merge join: inputs already sorted.

Q: What is the classic nested-loop disaster?
A: Statistics predict 10 outer rows, so the optimizer picks a nested loop, but 2 million rows arrive. It does 2 million index lookups instead of one hash build — 200 ms becomes 40 minutes.

Q: Name the three causes of a plan going bad with no code change.
A: Stale statistics, correlated predicates (city = Mumbai AND country = India estimated as independent), and parameter sniffing (a cached plan built for a rare value reused for a common one).

Q: Why are deep join trees fragile?
A: Estimation errors multiply as they move up the tree — 2× off per join becomes 8× after three joins — and the plan space grows factorially past 8–10 tables.

Q: What do you look at first in EXPLAIN ANALYZE?
A: Estimated versus actual rows at each node. A gap above about 10× marks where the optimizer had bad information, and everything above that node inherits the error.

Q: What does vectorized execution buy, and where doesn't it help?
A: Processing about 1,024 values per operator call amortises per-row overhead and lets the loop use SIMD — 10–100× on analytical scans. It does nothing for a point lookup returning one row.
```

## What to carry forward

- The plan, not the SQL, determines runtime — and the plan hinges on **cardinality estimates**, the optimizer's guesses about how many rows each step will produce.
- **Three join algorithms**, each with a regime where it's right and one where it's catastrophic.
- **Estimation errors multiply up the tree**, which is why deep join trees are fragile.
- Read `EXPLAIN ANALYZE` for **estimated vs actual rows** first; everything else is downstream of that ratio.
- **Vectorized execution** amortises interpreter overhead over batches — a 10–100× analytical win, and no help at all for point lookups.
