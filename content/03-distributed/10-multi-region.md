---
title: Multi-Region Architecture
summary: Active-passive vs active-active, data residency, the latency floor you can't optimize away, and cell-based architecture for bounding blast radius.
difficulty: Hard
scope: HLD
tags: [multi-region, geo, disaster-recovery, cells]
prereqs: [replication, cap-pacelc, consensus]
---

:::predict Guess first
1. A write must be confirmed by a region on another continent. Can it ever take less than about 80 milliseconds?
2. Two regions both accept writes. How could you set things up so they never write the same record?
3. Your service runs in two regions, each at 70% load. One region fails. What happens?
:::

## Why go multi-region

Four distinct motivations, and they demand different architectures. Establishing *which one* applies is the first move.

1. **Latency** — users far from your region pay 150–300 ms round trips. No server optimization touches that; only moving data closer does.
2. **Disaster recovery** — an entire region can fail. If that's unacceptable, you need capacity elsewhere.
3. **Data residency** — regulation may require certain users' data to physically stay in a jurisdiction.
4. **Scale** — rare, but some workloads exceed what one region can provide.

:::interview Push back before agreeing
Multi-region roughly doubles cost and multiplies complexity by considerably more. "Is this for latency, disaster recovery, or compliance? If it's disaster recovery, a **warm standby** — a second region kept running and up to date, but serving no traffic until needed — with a ten-minute recovery time is far cheaper than **active-active**, where every region serves live traffic all the time. If it's latency, a CDN plus read replicas gets most of the benefit without distributing writes. I'd only go active-active for writes if we genuinely need sub-100ms writes globally or region-level availability." Interrogating the requirement is the senior move.
:::

## The latency floor

Physics sets the budget, and every design below is a response to this table:

| Route | RTT (real-world) |
|---|---|
| Same AZ | < 1 ms |
| Cross-AZ, same region | 1–2 ms |
| US East ↔ US West | ~60 ms |
| US ↔ Europe | ~80–100 ms |
| US ↔ Asia | ~150–200 ms |
| Antipodal | ~250–300 ms |

**Any synchronous cross-region operation costs at least one of these.** A write requiring acknowledgment from another continent cannot be fast. That single fact drives everything: either you accept the latency, or you accept weaker consistency.

## The patterns

### Active–passive (warm standby)

One region serves everything; another holds replicated data, ready to take over.

```diagram
   users ──► REGION A (active)  ══async replication══► REGION B
                                                       (standby)
   failover: promote B, repoint DNS/anycast
```

**Pros:** simple, no write conflicts, no distributed transactions, and your application is essentially unchanged.
**Cons:** the standby is idle capacity you pay for; failover is a real, risky operation; async replication means an RPO of seconds. (RPO, *recovery point objective*, is how much recent data you can lose. Writes the active region accepted but hadn't yet copied to the standby — usually the last few seconds — are lost when it dies.)

**Failover is the hard part.** Detecting region failure, promoting the database, redirecting traffic, and refilling the standby's empty caches takes 5–30 minutes if practiced and much longer if not.

The detail most designs miss: **an untested failover doesn't work.** Run regular *game days* — scheduled drills where you deliberately fail over for real. Otherwise the first real attempt discovers that a DNS TTL is 24 hours, a secret only exists in region A, and the standby database was three days behind.

### Active–active, partitioned writes (the sweet spot)

Both regions serve traffic, but every user (or account, or tenant) is assigned a **home region** that owns their writes. Reads can be served anywhere; changes always go home. That single rule removes conflicts entirely, because two regions never write the same record.

```diagram
   EU users → EU region (owns EU user data, writes locally)
   US users → US region (owns US user data, writes locally)

   Cross-region reads are served from async replicas
   A EU user's write always routes to the EU region
```

**This is the pattern to propose for most active-active requirements.** Both regions serve traffic and are warm (so failover is proven continuously), writes are local and fast, and — crucially — **there are no write conflicts**, because a given record has exactly one writer.

**Costs:** you need routing that knows each entity's home region; a user travelling abroad gets slower writes (usually fine); and cross-entity operations spanning regions need a [saga](distributed-transactions.html).

This also maps neatly onto **data residency** — the home region *is* the compliance boundary.

### Active–active, conflicting writes

Both regions accept writes to the same data. Now you must resolve conflicts:

- **Last-write-wins** — simple, lossy, and dependent on clocks you [can't trust](clocks.html).
- **[CRDTs](crdts.html)** — automatic convergence, when the data type allows.
- **Application merge** — correct, expensive to build for every type.

Only accept this when you truly cannot partition ownership. It's the most expensive option in engineering time and the most likely to produce subtle data bugs.

### Global consensus (Spanner-style)

Synchronous replication across regions via Paxos/Raft. Strong consistency everywhere.

**Cost:** every write pays a cross-region round trip — 100 ms+ globally, irreducibly. Correct for financial ledgers and global uniqueness constraints; wrong for a social feed.

Note the mitigation these systems use: place all replicas of a shard in *nearby* regions (e.g. three US regions) so the quorum round trip is 30 ms, not 200 ms — you get regional fault tolerance without paying the global latency.

**Amazon Aurora DSQL** (generally available May 2025) is a newer take on the same goal, and a useful contrast because it avoids locks entirely. It's a serverless, Postgres-compatible distributed SQL database whose multi-Region clusters are active–active with strong consistency. Two Regions each have a full endpoint you can read and write through, and both behave as one database. A third *witness* Region stores only the transaction log, not the data. That gives three voters — enough for a majority if one Region fails — without paying for a full third copy.

```diagram
   read:    served from a snapshot (MVCC), no locks, no coordination
   write:   buffered inside the transaction
   COMMIT:  "adjudicators" check whether anything you read was changed
            by a transaction that committed first
              no conflict → append to the JOURNAL (the ordered, replicated
                            log), durable across AZs — and across
                            Regions for a multi-Region cluster
              conflict    → abort; the client retries the transaction
```

Two consequences worth naming. The cross-Region round trip is paid **once per transaction, at commit**, not once per statement, which is what makes strong consistency across Regions tolerable. And because it uses [optimistic concurrency](distributed-transactions.html) rather than locking, nobody waits on anybody during the transaction. Instead, when two transactions touch the same rows, one of them fails at commit and must be retried — the same contract as serializable snapshot isolation in a single database. Snapshot timestamps depend on closely synchronised clocks (AWS's precision time service), echoing Spanner's reliance on bounded clock uncertainty; see [clocks](clocks.html).

## Data strategy

Classify your data — this is the analysis that produces a good design:

| Class | Example | Strategy |
|---|---|---|
| **Global, read-mostly** | Product catalog, config, feature flags | Replicate everywhere async; stale by seconds is fine |
| **User-partitioned** | Profiles, posts, orders | Home region per user; replicate for reads |
| **Region-local** | Sessions, caches, rate limits | Don't replicate at all — regenerate locally |
| **Globally consistent** | Balances, inventory, usernames | Consensus, or a single authoritative region |

The insight worth stating: **most data doesn't need global consistency.** Once you separate these classes, only a small core needs the expensive treatment, and everything else can be fast and local.

## Traffic routing

- **GeoDNS** — the DNS server answers with the IP of the region nearest the asker. Universal, but coarse: it sees the location of the user's DNS resolver (often their ISP's, sometimes in another city or country), not the user. And slow to fail over, because clients and resolvers cache the old answer until its TTL runs out.
- **Anycast** — every region announces the *same* IP address, and internet routing (BGP) delivers each user's packets to the nearest one. Fast failover: a failed region simply stops announcing the address, and traffic flows to the next-nearest within seconds. No DNS caching problem.
- **Application-level routing** — a lightweight global tier redirects to the correct home region. Necessary for partitioned-write architectures, because routing must follow *data ownership*, not geography.

**Capacity is the trap.** If region A fails and its traffic moves to region B, does B have room? Two regions each running at 70% cannot absorb each other — the survivor would need to run at 140%. Tolerating single-region failure means running each at ≤50%, which is expensive — and this is exactly the kind of cost reasoning that distinguishes a senior answer. With three regions, a failed region's load splits between two survivors, so each can run at about 66% and keep only ~33% spare. That's why three often beats two.

## Cell-based architecture

The most valuable idea in this topic, and it applies well below multi-region scale.

Instead of one large system per region, run many independent **cells**, each a complete, self-contained stack serving a slice of users.

```diagram
   REGION
   ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐
   │  CELL 1  │ │  CELL 2  │ │  CELL 3  │ │  CELL 4  │
   │ lb·app·db│ │ lb·app·db│ │ lb·app·db│ │ lb·app·db│
   │ users A-F│ │ users G-M│ │ users N-S│ │ users T-Z│
   └──────────┘ └──────────┘ └──────────┘ └──────────┘
         ▲ thin routing layer maps user → cell
```

**Why this is powerful:**

- **Bounded blast radius.** A cell failing affects 1/N of users, not all of them. This changes an outage from "the product is down" to "8% of users are affected."
- **Deployment safety.** Roll out to one cell, watch, then proceed. A bad deploy is contained by construction — and since [most outages are caused by change](../01-fundamentals/availability-slas.html), this addresses the dominant failure cause directly.
- **Known scaling unit.** You've load-tested one cell, so capacity planning is multiplication rather than guesswork.
- **Testable failure.** Killing a cell in production is a survivable experiment.

**Costs:** the routing layer becomes critical (keep it dumb, static, and highly cached); cross-cell operations are awkward; per-cell overhead means lower utilization; and any truly global data must live outside the cells.

[Cells & shuffle sharding](cells-and-shuffle-sharding.html) goes deeper: sizing cells, keeping the router boring, migrating customers between cells, and shuffle sharding to contain a single toxic customer.

:::goat Bring up cells unprompted
It is rarely proposed, and it is what operational maturity actually looks like:

"Rather than one large deployment per region, I'd partition into cells of about 100K users each. That bounds the blast radius of any failure or bad deploy to a few percent of users, gives me a known scaling unit, and lets me do staged rollouts cell by cell. The tradeoff is a routing layer I need to keep extremely simple and highly available, plus lower per-cell utilization."
:::

## Things that break at multi-region scale

Worth having ready as a checklist:

- **Sequential IDs.** Two regions generating IDs from a shared sequence requires coordination on every insert. Use [UUIDv7 or Snowflake](../02-building-blocks/unique-id-generation.html) with region-encoded bits.
- **Uniqueness constraints.** "Unique username" cannot be enforced locally in two regions accepting writes. Either route all registrations through one region, or accept a reconciliation process.
- **Caches.** Invalidation across regions is asynchronous, so a stale entry can persist in one region after an update in another. Use short TTLs rather than trying to make invalidation synchronous.
- **Sessions.** Don't replicate them; use signed tokens so any region can validate without shared state.
- **Rate limits.** A truly global limit means checking with other regions on every single request, adding a cross-region round trip to each one. The usual answer is per-region limits at 1/N of the global budget, accepting imprecision (a user hitting two regions might get slightly more than their limit).
- **Cross-region egress cost.** Cloud providers charge for data leaving a region. Often a genuinely large line item, and one that is routinely left out of estimates. Replicating everything everywhere is expensive in ways that show up on the bill rather than the diagram.

:::exercise Design across regions
1. Three regions, 150 ms apart. A write must be durable in two regions before acknowledgement. What is the floor write latency from each region?
2. Active-active versus active-passive versus regional sharding. For a global chat product, argue each and pick one.
3. A user travels from Singapore to London mid-session. What breaks, and how does your design handle it?
4. Region A is partitioned from B and C for 20 minutes. Walk through what each region does, and what reconciliation looks like when it heals.
5. Compute the cost difference between cross-region replication of everything versus regional sharding with cross-region reads. At what read/write ratio does each win?
:::

:::paper Geo-distribution
*Spanner* (Corbett et al., OSDI 2012) is the strongly-consistent globally-distributed design, and is explicit about the latency it pays. *Dynamo* (DeCandia et al., SOSP 2007) is the opposite pole.

*Don't Settle for Eventual: Scalable Causal Consistency for Wide-Area Storage with COPS* (Lloyd et al., SOSP 2011) is the middle ground — causal consistency across regions, which is often exactly what applications need.
:::

## Check yourself

```recall
Q: Name the four reasons to go multi-region — and why it matters which one.
A: Latency, disaster recovery, data residency, or scale. Each needs a different design, and multi-region roughly doubles cost, so a warm standby or CDN plus read replicas may meet the real need.

Q: Why is an untested failover dangerous?
A: Failover is a risky multi-step operation that takes 5–30 minutes even when practised. Untested, the first real attempt discovers stale replicas, missing secrets and day-long DNS TTLs. Run game days.

Q: What is "active–active with partitioned writes", and why is it the sweet spot?
A: Every user or tenant has a home region that owns their writes, while reads are served anywhere. Both regions stay warm, writes are local and fast, and there are no write conflicts because each record has one writer.

Q: When do global consensus stores make sense, and how do they limit latency?
A: For ledgers and global uniqueness, where every write pays a cross-region round trip. They place a shard's replicas in nearby regions so the quorum round trip is about 30 ms, not 200.

Q: How do you classify data for a multi-region design?
A: Global read-mostly (replicate everywhere asynchronously), user-partitioned (home region), region-local (don't replicate — sessions, caches, limits), and globally consistent (consensus or one authoritative region). Most data doesn't need the last class.

Q: Why can't two regions at 70% absorb each other's failure, and why do three regions help?
A: The survivor would need 140%. Two regions must run at 50% or less; with three regions each needs only about 33% headroom.

Q: What is a cell-based architecture, and what does it buy?
A: Many independent, complete stacks (cells), each serving a slice of users behind a thin router. A failure or bad deploy affects one cell's users, rollouts go cell by cell, and one load-tested cell is the scaling unit.

Q: Name three things that break at multi-region scale.
A: Shared sequential IDs, uniqueness constraints enforced locally in two regions, cross-region cache invalidation, replicated sessions (use signed tokens), global rate limits, and cross-region egress costs.
```

## What to carry forward

- Find out why you need multi-region first — latency, disaster recovery, residency or scale need different designs.
- Cross-region round trips are a physical floor: accept the latency or weaker consistency.
- Prefer active–active with a home region per entity; avoid conflicting writes unless ownership can't be partitioned.
- Classify data — most of it doesn't need global consistency — and size regions to absorb a failed one.
- Cells bound the blast radius of failures and deploys, even within one region.
