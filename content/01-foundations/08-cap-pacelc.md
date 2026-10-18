---
title: CAP, PACELC & the Real Tradeoff
summary: Why "pick two of three" is wrong, what a partition actually forces you to choose, and the tradeoff that matters far more in practice — the one you make when nothing is broken.
difficulty: Medium
scope: Core
tags: [cap, consistency, availability]
prereqs: [scalability-basics, networking]
---

:::predict Guess first
1. CAP is often quoted as "pick two of consistency, availability and partition tolerance". Can a distributed system choose consistency and availability and skip partition tolerance?
2. Partitions are rare. What trade-off do you make the rest of the time, when the network is fine?
3. A five-node cluster splits 3 and 2. In a consistency-first system, what happens to the 2-node side?
:::

## The theorem, stated correctly

CAP is the most-cited and most-misquoted idea in system design. The pop version — *"pick two of Consistency, Availability, Partition tolerance"* — is wrong in a way that leads to real design errors.

A **network partition** is the situation this whole theorem is about: two groups of your machines are each alive and working, but can't reach each other. Not "a server crashed" — both halves are running, and each one cannot tell whether the other is dead or merely unreachable.

The actual statement:

> In the presence of a **network partition**, a distributed system must choose between **consistency** and **availability**.

The terms, precisely:

- **C (Consistency)** — here meaning *linearizability*: every read sees the most recent completed write, so the whole system behaves as though there were only ever one copy of the data, no matter how many machines actually hold it. Note this is **not** the C in ACID (the database transaction guarantees), which is about database rules staying satisfied. Same letter, different concept, and conflating them produces genuinely wrong designs.
- **A (Availability)** — every request to a *non-failed* node receives a non-error response. Note: it says nothing about latency. A response after 90 seconds is "available" by this definition, which is one reason CAP is less practically useful than it appears.
- **P (Partition tolerance)** — the system continues operating when the network drops or delays messages between nodes.

## Why "pick two" is nonsense

**You do not choose P.** Partitions are a property of networks, not a design option. Cables get cut, switches fail, routes flap, a datacenter loses connectivity. If your system spans more than one machine, partitions *will* happen.

So "CA" is not an available choice for a distributed system. Claiming CA means claiming your network never fails — and when it does, you get neither C nor A.

The real decision is binary and only applies during the partition:

```diagram
              Partition happens: nodes A and B can't talk

    ┌──────────────────────────┬──────────────────────────┐
    │  CP: choose consistency  │  AP: choose availability │
    ├──────────────────────────┼──────────────────────────┤
    │  Minority side REFUSES   │  BOTH sides ACCEPT       │
    │  reads/writes            │  reads/writes            │
    │                          │                          │
    │  ✓ never returns stale   │  ✓ always answers        │
    │  ✗ some users see errors │  ✗ replicas diverge;     │
    │                          │    must reconcile later  │
    └──────────────────────────┴──────────────────────────┘
```

There's no third door. Either you refuse to answer without confirmation you're current, or you answer and risk being wrong.

:::interview How to say it
"CAP is really about what happens during a partition. Since I can't avoid partitions, my choice is whether the minority side rejects requests to stay correct, or serves them and reconciles later. For a payment ledger I'd take CP — a declined transaction is recoverable, a double-spend isn't. For a like counter I'd take AP, because showing a stale count for a few seconds is invisible to users."

That framing takes fifteen seconds to state and is materially more accurate than "pick two."
:::

## CP in practice

The minority side stops serving. Concretely: a system using majority quorums — a write counts only once more than half the nodes have agreed to it — (Raft, Paxos, ZooKeeper, etcd, Spanner, HBase, and MongoDB in its default configuration) elects a leader on the majority side. The minority — say 2 of 5 nodes — can't reach quorum, so it rejects writes and (for linearizable reads) rejects reads too.

**Consequence:** if your cluster splits 3/2, roughly 40% of your capacity goes dark rather than serve possibly-stale data.

**Right for:** financial ledgers, inventory with hard limits (last concert ticket), unique username assignment, distributed locks, configuration and service discovery, anything where two answers can't both be right.

## AP in practice

Every node keeps serving from whatever it has. Writes are accepted on both sides, so replicas diverge and must be reconciled when the partition heals.

Reconciliation strategies, weakest to strongest:

- **Last-write-wins** by timestamp. Simple, but the losing write is silently thrown away. It also trusts each machine's clock, and clocks on different machines drift apart — so the "latest" timestamp may not belong to the write that actually happened last. Fine for caches, dangerous for user data.
- **Vector clocks / version vectors** — detect when two writes happened without either one having seen the other, and hand both versions (*siblings*) to your code to merge. Correct, but pushes the merge decision onto you.
- **[CRDTs](../03-distributed/crdts.html)** — data structures designed so that replicas always end up identical, whatever order the updates arrive in. Example: a like counter where each replica counts only its own likes, and the total is the sum of all of them. The best option when your data fits one (counters, sets, text).
- **Application-level merge** — a shopping cart union, a "you have conflicting edits" prompt.

**Right for:** social feeds, view/like counters, product catalogs, shopping carts, DNS, session stores, anything where availability beats momentary precision. Dynamo, Cassandra, Riak, and CouchDB sit here.

:::trap "Cassandra is AP, therefore inconsistent"
Cassandra is tunable per query. Say each piece of data is stored on 3 nodes (replication factor, RF=3). A `QUORUM` write waits for 2 of those 3 to confirm; a `QUORUM` read asks 2 of the 3. Writing W nodes and reading R nodes out of N copies, you get R + W > N (2 + 2 > 3). That means the nodes you read from always overlap the nodes that took the latest write, so at least one of them has it. This gives strong-ish consistency for those operations — and you've traded away availability, since a partition can leave you unable to reach 2 of the 3. The label describes the default posture, not a fixed property. Saying "it's tunable per operation, and here's the R + W > N condition" is a materially stronger answer.
:::

## PACELC — the more useful model

CAP only says anything about partitions, which are rare. PACELC (Abadi, 2010) extends it to the 99.9% of the time when the network is fine:

> **If Partition** → choose **A**vailability or **C**onsistency.
> **Else** → choose **L**atency or **C**onsistency.

The `ELC` half is the one that shapes your architecture day to day. Even with a perfect network, keeping copies in agreement means the machines have to **talk to each other before answering** — and every one of those conversations is a round trip you pay for in latency. A strongly consistent write across three copies in three availability zones (AZs — separate buildings in the same region, so they don't fail together) costs at least one trip between buildings. Across regions, it costs tens to hundreds of milliseconds — irreducibly.

So the everyday tradeoff is: **do you pay latency on every single operation to guarantee freshness?**

| System | Partition | Else | Reading |
|---|---|---|---|
| Spanner | PC | EC | Consistency always; pays latency (TrueTime commit-wait: each commit waits out clock uncertainty) |
| DynamoDB (default) | PA | EL | Fast and available; eventually consistent reads |
| DynamoDB (strong reads) | PC | EC | Opt into consistency per request, pay for it |
| Cassandra (default) | PA | EL | Tunable, but defaults to speed |
| MongoDB (default) | PC | EC | Majority writes to primary |
| Redis (async replica) | PA | EL | Replication is async; failover can lose writes |
| PostgreSQL (sync replica) | PC | EC | Commit waits for standby ack |

:::goat Use PACELC unprompted
"This is really a PACELC question. Partitions are rare, so the more important decision is the ELC side: do I pay a cross-AZ round trip on every read for freshness? For the profile service, no — I'll read from a local replica and accept ~200ms of staleness. For the balance check before a transfer, yes — I'll pay the round trip." That framing lands as unusually well-read.
:::

## Consistency is per-operation, not per-system

The strongest correction to the whole CAP framing: **real systems don't pick one point on the spectrum.** They pick one *per operation*, because different data has different costs of being wrong.

In a single e-commerce system:

| Operation | Choice | Why |
|---|---|---|
| Add to cart | AP | Never block a purchase; merge carts on conflict |
| Product reviews | AP | Stale by 30s is invisible |
| Inventory display | AP | "In stock" can be approximate |
| **Checkout / decrement stock** | **CP** | Overselling is a real cost |
| **Payment capture** | **CP** | Non-negotiable |
| Order history | AP (read replica) | Slightly stale is fine |
| Recommendations | AP | Precomputed, staleness expected |

Notice how little of the system needs strong consistency — typically only the transactional core. Recognizing that lets you keep the fast, cheap, available path for most traffic and pay for coordination only where it's genuinely required. That is what mature architectures actually look like, and saying so is a strong signal.

## What CAP doesn't tell you

Be ready for this pushback, because it's the follow-up a strong interviewer asks:

- **It ignores latency.** A system that responds in 30 seconds is "available." Users disagree. In practice, a slow response and an error are the same thing.
- **It's binary.** Real partitions are partial and asymmetric — one node reachable from some peers but not others, high packet loss rather than a clean break, or *gray failures*, where a node still passes health checks but is too slow or broken to do real work.
- **Its "C" is only linearizability.** There's a whole spectrum of useful weaker guarantees — causal consistency, read-your-writes, monotonic reads — that CAP flattens into "not C". See [Consistency Models](consistency-models.html); those middle options are where most good designs actually live.
- **It says nothing about durability** — whether a write you were told succeeded survives a crash — which is often the property people actually cared about.

:::exercise Classify by operation, not by system
Take an e-commerce checkout flow and, for each of these, decide CP or AP and justify in one sentence: browse catalogue, add to cart, apply a discount code, reserve inventory, capture payment, send confirmation email, update the recommendation model.

1. How many needed CP? Does that match your intuition before you started?
2. For each AP choice, name the reconciliation strategy when replicas diverge.
3. For each CP choice, say what the user sees during a partition.
4. Now do the ELC half: for each operation, would you pay a cross-region round trip for freshness when the network is healthy?
:::

:::paper The originals
Eric Brewer's CAP conjecture was presented at PODC 2000; Gilbert and Lynch's *Brewer's Conjecture and the Feasibility of Consistent, Available, Partition-Tolerant Web Services* (2002) is the formal proof and the precise statement.

Daniel Abadi's *Consistency Tradeoffs in Modern Distributed Database System Design* (IEEE Computer, 2012) introduces PACELC. Brewer's own *CAP Twelve Years Later: How the "Rules" Have Changed* (2012) is his retraction of the popular reading.
:::

## Check yourself

```recall
Q: State CAP correctly.
A: When a network partition happens, a distributed system must choose between consistency (linearizability) and availability. It is not "pick any two".

Q: Why is "CA" not an option for a distributed system?
A: Partitions are a property of networks, not a design choice — cables get cut and switches fail. Claiming CA means claiming the network never fails; when it does, you get neither.

Q: In a CP system that splits 3/2, what does the minority side do, and what does it cost?
A: It can't reach a quorum, so it refuses writes and linearizable reads. Roughly 40% of capacity goes dark rather than serve possibly stale data.

Q: Name three ways an AP system reconciles diverged replicas, weakest first.
A: Last-write-wins by timestamp, which silently loses data; version vectors, which surface conflicts to the application; CRDTs, which converge mathematically; or an application-level merge such as a cart union.

Q: What does PACELC add to CAP?
A: Else — when there is no partition — choose latency or consistency. Keeping copies in agreement costs round trips on every operation even on a healthy network, and that everyday trade shapes architecture more than partitions do.

Q: Cassandra is "AP". When can it give strong-ish consistency?
A: It is tunable per query. QUORUM reads and QUORUM writes with three replicas give R + W > N, so reads see the latest write — at the cost of availability when a quorum can't be reached.

Q: In an e-commerce system, which operations need CP and which can be AP?
A: CP: checkout stock decrements and payment capture, where overselling or double-charging costs real money. AP: cart, reviews, catalogue, recommendations, order history, where brief staleness is invisible.

Q: Name two things CAP doesn't tell you.
A: It ignores latency (a 30-second answer counts as "available"), treats partitions as clean and binary, flattens the whole spectrum of weaker guarantees into "not C", and says nothing about durability.
```

## What to carry forward

- CAP only applies during a partition: refuse to answer to stay correct (CP), or answer and reconcile later (AP).
- Partition tolerance is not optional, so "CA" is not a real choice for a distributed system.
- PACELC's "else" half — latency versus consistency on a healthy network — is the trade you make every day.
- Choose per operation, not per system: usually only the transactional core needs strong consistency.
- Know CAP's blind spots: latency, partial partitions, the middle of the consistency spectrum, durability.
