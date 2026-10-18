---
title: The Network Between Your Boxes
summary: TCP handshakes, congestion control, head-of-line blocking, and TLS cost — why the arrows in your architecture diagram are the expensive part.
difficulty: Medium
scope: Core
tags: [fundamentals, networking, tcp, latency]
prereqs: [latency-throughput]
unlocks: Reading a latency budget correctly, and knowing which arrows in a diagram cost real money.
---

:::predict Guess first
1. A server is 50 ms away. How long does a brand-new HTTPS request take before your server even starts working on it?
2. Why might a 20 KB response take noticeably longer than a 12 KB one on a fast connection?
3. Every layer of a four-layer call chain retries failed calls three times. One user request can become how many database queries?
:::

## The arrows are not free

Architecture diagrams draw services as boxes and network calls as arrows. The boxes get all the attention. But in a typical request path, **most of the wall-clock time is spent in the arrows** — and almost none of it is spent transmitting bytes.

Understanding what happens inside an arrow tells you why the fix for slow systems is so often "make fewer calls" rather than "make each call faster."

One unit runs through this whole page: **RTT**, the round trip time — how long a message takes to reach the other machine *and* the reply to come back. Everything below is counted in round trips, because that's what actually costs you.

## What one HTTPS request actually costs

```viz
{
  "type": "steps",
  "caption": "A cold HTTPS request to a server 50 ms away. Four round trips before a single byte of your data moves.",
  "steps": [
    { "label": "DNS", "sub": "0-100 ms · cached or not", "accent": "#38bdf8" },
    { "label": "TCP handshake", "sub": "1 RTT · SYN, SYN-ACK, ACK", "accent": "#22d3ee" },
    { "label": "TLS handshake", "sub": "1 RTT (1.3) or 2 (1.2)", "accent": "#a78bfa" },
    { "label": "Request + response", "sub": "1 RTT + server time", "accent": "#4ade80" },
    { "label": "Slow start", "sub": "more RTTs if the response is large", "accent": "#fbbf24" }
  ]
}
```

:::derive The cost of a cold connection
```
   Server 50 ms round trip away, TLS 1.3, DNS uncached:

     DNS lookup                    50 ms   (often more; multiple lookups)
     TCP handshake        1 RTT =  50 ms
     TLS 1.3 handshake    1 RTT =  50 ms
     Request → response   1 RTT =  50 ms
                                  ───────
     Total before server work:    200 ms

   The same request on a warm, already-open connection:

     Request → response   1 RTT =  50 ms

   → The connection setup costs 3× the request itself.
```
:::

**This is why connection pooling is not a micro-optimisation.** It removes 150 ms of pure overhead from every call. It is also why HTTP keep-alive, persistent gRPC channels, and long-lived database connections exist, and why a service that opens a fresh connection per request will be inexplicably slow no matter how fast its code is.

:::goat The framing that lands
"The dominant cost in this call path is round trips, not bytes and not CPU. So the design question is *how many round trips does one user action require* — and my job is to get that number down."

That reframing leads directly to connection reuse, batching, pipelining (sending several requests without waiting for each reply), and colocating chatty services (putting services that call each other constantly in the same datacentre, or the same machine). It's a much better instinct than optimising the handler.
:::

## TCP: congestion control and slow start

TCP does not start sending at full speed. It has no idea what the network between you can carry, so it feels its way — sending a little, and doubling each round trip until something gets dropped. That ramp-up is called **slow start**, and it's why small responses feel instant while large ones feel sluggish even on a fast connection.

TCP counts data in **segments** — one packet's worth, about 1.4 KB. The amount it's allowed to send before waiting for the other side to confirm receipt is the **congestion window**.

```diagram
   TCP SLOW START (initial window = 10 segments ≈ 14 KB)

     RTT 1:   10 segments   ~14 KB      cumulative ~14 KB
     RTT 2:   20 segments   ~29 KB      cumulative ~43 KB
     RTT 3:   40 segments   ~58 KB      cumulative ~101 KB
     RTT 4:   80 segments  ~116 KB      cumulative ~217 KB

   → A 200 KB response over a 50 ms RTT link needs ~4 RTTs = 200 ms
     of transfer time, even on a gigabit connection.
     The bottleneck is not bandwidth. It is round trips.
```

:::math The 14 KB rule
Because the initial congestion window is ~10 segments (~14 KB), **the first 14 KB of any response arrives in one round trip.** Everything past that costs at least one more.

This is the real reason "keep your critical HTML/CSS under 14 KB" was ever advice — it's a TCP fact, not a web-design preference. The same logic applies to API responses: a 12 KB response and a 20 KB response can be a full RTT apart.
:::

**Bandwidth-delay product** is the related idea worth carrying. TCP never sends unlimited data: after sending up to a *window's* worth of bytes, it stops and waits for the receiver to acknowledge them. That acknowledgement takes a full round trip to arrive. So to keep a link busy, the window must hold at least as many bytes as the link can carry during one round trip:

```
   BDP = bandwidth × round-trip time

   1 Gb/s link, 100 ms RTT:
     BDP = 125 MB/s × 0.1 s = 12.5 MB

   → To saturate that link you must keep 12.5 MB of unacknowledged
     data in flight. If the TCP window caps at 64 KB, you achieve
     64 KB / 0.1 s = 640 KB/s — 0.5% of the link.
```

The original TCP header can only express a window up to 64 KB; *window scaling* is the extension that lets it grow far larger. This is why long-distance bulk transfer needs window scaling, parallel streams, or a protocol that isn't TCP. A "slow transatlantic link" is very often a fast link where window scaling is off — the sender spends most of each round trip idle, waiting for acknowledgements.

## Head-of-line blocking, three times over

**Head-of-line blocking** is a queue where the item at the front is stuck, so everything behind it waits — even though those items are perfectly ready to go. One shopper arguing at the till holds up ten people with a single item each.

The same failure appears at three layers, and knowing which one you have determines the fix.

```viz
{
  "type": "compare",
  "caption": "The same words describe three different problems at three different layers.",
  "left": {
    "title": "HTTP/1.1 — application layer",
    "items": [
      "One request per connection at a time",
      "A slow response blocks the next request",
      "Fix: 6 parallel connections per origin",
      "Fix properly: HTTP/2 multiplexing"
    ]
  },
  "right": {
    "title": "TCP — transport layer",
    "items": [
      "One lost packet stalls the whole stream",
      "HTTP/2 multiplexes over ONE TCP connection",
      "→ one loss stalls every multiplexed request",
      "Fix: HTTP/3 over QUIC, per-stream recovery"
    ]
  }
}
```

The third case is the one that bites in backend systems: **head-of-line blocking in a message queue partition** (a partition is one strictly ordered lane of a queue, processed in order). A single *poison message* — one that fails every time it's processed — sits at the front of the lane. Because messages must be handled in order, everything behind it waits, no matter how many consumers you add. The fix is not parallelism. It's a bounded retry policy (try a few times, then give up) plus a *dead-letter queue* — a side queue where the failing message is parked so the rest can flow. See [message queues](../02-building-blocks/message-queues.html).

:::trap "HTTP/2 solved head-of-line blocking"
It solved it at the HTTP layer and *concentrated* it at the TCP layer. Multiplexing — running many requests down a single connection at once — means one dropped packet stalls all 100 of them until it's re-sent.

On a clean datacenter network this is a good trade. On a lossy mobile network it can be worse than HTTP/1.1's six connections. HTTP/3 fixes it properly by running over QUIC (UDP), where each stream recovers independently.
:::

## Protocol choice, briefly

| Protocol | Round trips to first byte | Multiplexing | Where it fits |
|---|---:|---|---|
| HTTP/1.1 | TCP + TLS + 1 | None (6 connections/origin) | Simple, universally supported |
| HTTP/2 | TCP + TLS + 1 | Yes, one TCP connection | Default for internal APIs and modern web |
| HTTP/3 (QUIC) | 1 (0 on resumption) | Yes, per-stream recovery | Lossy or mobile networks, high-RTT paths |
| gRPC (HTTP/2) | Same as HTTP/2 | Yes, plus streaming | Internal service-to-service; binary, schema'd |
| WebSocket | TCP + TLS + upgrade | One bidirectional stream | Server push, [realtime](../02-building-blocks/realtime.html) |

QUIC's 0-RTT resumption is the notable one: a returning client can send application data in the *first packet*, eliminating handshake cost entirely. The catch is that 0-RTT data is *replayable*: an attacker who records that first packet can send it again, and the server will process it again. So it must only carry *idempotent* requests — ones where doing it twice has the same effect as doing it once, like "fetch my profile", never "charge my card". A direct application of [idempotency](../03-distributed/idempotency.html).

## TLS is cheap now, but not free

The old advice that "TLS is expensive" is mostly obsolete. Once a connection is set up, the data itself is encrypted with *symmetric* encryption (both sides share one key). Modern CPUs have dedicated instructions for it (AES-NI), so it runs at gigabytes per second and costs single-digit percent CPU.

What still costs:

- **The handshake.** One RTT for TLS 1.3, two for 1.2. This is latency, not CPU, and it's why session resumption (a returning client skipping part of the handshake) and connection reuse matter.
- **Asymmetric crypto on the handshake.** During the handshake the server proves its identity with public-key maths (*asymmetric* crypto), which is far slower than the symmetric kind. An RSA-2048 signature is ~1 ms of CPU. At 10,000 new connections/s that is 10 cores doing nothing but handshakes. ECDSA is roughly 10× cheaper — a genuinely free win.
- **Certificate validation and OCSP.** OCSP is how a client checks with the certificate's issuer that the certificate hasn't been revoked. If the client stops to ask, that's an entire extra network round trip to a third party. *OCSP stapling* removes it: the server fetches a recent signed "still valid" answer itself and attaches it to the handshake.

## Timeouts, retries, and how they cause outages

Every network call needs a deadline, because the failure mode without one is unbounded. But naive retries turn a small problem into an outage.

```diagram
   RETRY AMPLIFICATION

   A service is degraded; 20% of calls time out.
   Every layer retries 3 times.

     Client → Gateway → Service → Database
        ×3       ×3        ×3

     One user request → up to 27 database queries

   → The retries generate more load than the original traffic,
     which deepens the degradation, which triggers more retries.
     This is a metastable failure: it does not recover when the
     original trigger goes away.
```

What actually works:

- **Exponential backoff with full jitter.** Wait longer after each failed attempt (*exponential backoff*), and make each wait a random amount (*jitter*). Without the randomness, every client that failed at the same moment also retries at the same moment — 1 s later, then 2 s, then 4 s — hitting the struggling server in synchronised waves. `sleep = random(0, min(cap, base × 2^attempt))`.
- **Retry budgets.** Cap retries at a small percentage of total requests (say 10%), globally, rather than per-call. When the budget is exhausted, fail fast.
- **Circuit breakers.** After N consecutive failures, stop calling for a cooldown period and fail immediately instead. This converts a slow failure into a fast one, so the caller's threads aren't all stuck waiting on calls that were going to fail anyway.
- **Deadline propagation.** Pass the remaining time budget down the call chain. If a request has 50 ms left, the database call should not be given a 5 second timeout — it should fail immediately.
- **Retry only idempotent operations**, and only on errors that indicate the work definitely did not happen.

:::goat Deadline propagation is the senior move
Most systems set a static timeout per call. That means a request that has already spent 900 ms of its 1,000 ms budget will still start a fresh call with a 500 ms timeout, guaranteeing the client sees a timeout *after* the server did useless work.

Passing a deadline through the call chain — gRPC does this natively — means every layer knows how much time is left and can fail immediately rather than doing work whose result nobody will wait for. It also makes load shedding possible: a server can reject a request whose deadline has already expired before it even starts.
:::

## Where the bytes actually go

For most APIs the payload is small enough that bandwidth is irrelevant and round trips dominate. For media, bulk data, and fan-out systems, the opposite is true and egress cost becomes a line item on the bill.

Practical levers, in rough order of effect:

1. **Make fewer calls.** Batch, pipeline, or colocate. Nothing else comes close.
2. **Compress.** gzip is ~70% off text; brotli slightly better; zstd is faster than both at similar ratios. Never compress already-compressed media.
3. **Send less.** Returning only the fields asked for, paginating, and sending only what changed (delta updates) beat compressing a payload you shouldn't have sent.
4. **Move the data closer.** A [CDN](../02-building-blocks/cdn.html) turns a cross-continent transfer into a local one.
5. **Choose a tighter encoding.** Protobuf/Avro over JSON is typically 30–50% smaller and much faster to parse — worth it on internal high-volume paths, rarely worth the tooling cost on external APIs.

:::exercise Budget a real request
A user in Singapore loads a page from a service in Virginia (RTT ≈ 230 ms). The page requires: a DNS lookup, an HTTPS connection, an HTML document (8 KB), then three API calls (each 30 KB) that the browser cannot start until the HTML arrives.

1. What is the floor latency, assuming zero server processing and TLS 1.3?
2. The three API calls are issued in parallel over HTTP/2 on the existing connection. Does that change your answer? By how much?
3. You add a CDN edge in Singapore that terminates TLS (does the TCP and TLS handshakes with the user itself) but still fetches the content from Virginia. What improves, and what doesn't?
4. Which single change would help most: HTTP/3, a read replica in Singapore, or merging the three API calls into one?
:::

Reasoning to check yourself against: (1) ~4 RTTs ≈ 920 ms. (2) Parallel calls save two RTTs versus serial, so ~690 ms — multiplexing helps a lot here. (3) The two setup round trips now happen over the *short* link to Singapore, so they become nearly free. The edge talks to Virginia over a connection it already holds open, so no setup there either. But the actual content still has to come from Virginia, across the Pacific — so the API calls barely improve. (4) The read replica — it attacks propagation delay, which is the only irreducible term. Merging the calls is second and much cheaper to build.

:::paper Sources
Van Jacobson's *Congestion Avoidance and Control* (1988) is the origin of slow start and congestion avoidance. Ilya Grigorik's *High Performance Browser Networking* (O'Reilly, free online) is the best single treatment of everything on this page.

For the failure modes: Marc Brooker's writing on retries and jitter at AWS, and *Metastable Failures in Distributed Systems* (Bronson et al., HotOS 2021) on why retry storms don't self-heal.
:::

## Check yourself

```recall
Q: How many round trips does a cold HTTPS request (TLS 1.3) cost before your data moves, and what removes them?
A: TCP handshake plus TLS handshake — two round trips, plus DNS — before the request's own round trip. Reusing pooled, already-open connections removes them.

Q: What is TCP slow start, and what is the "14 KB rule"?
A: TCP starts with a small window (about 10 segments, ~14 KB) and doubles it each round trip. So the first ~14 KB of a response arrives in one round trip, and every extra doubling costs another.

Q: A 1 Gb/s link has a 100 ms round trip, but the TCP window is capped at 64 KB. What throughput do you get?
A: 64 KB per 100 ms ≈ 640 KB/s — about 0.5% of the link. Filling it needs the bandwidth-delay product, 12.5 MB, in flight.

Q: HTTP/2 "solved head-of-line blocking". What did it actually do?
A: It removed it at the HTTP layer by running many requests over one TCP connection — which concentrates it at the TCP layer: one lost packet stalls them all. HTTP/3 over QUIC recovers each stream separately.

Q: Why must QUIC 0-RTT data only carry idempotent requests?
A: 0-RTT data can be replayed by an attacker, so it must be safe to process twice.

Q: Each of three layers retries 3 times. How many database queries can one user request become, and why does that cause outages?
A: Up to 27 (3 × 3 × 3). The retries add load to an already degraded service, deepening the failure — a metastable state that persists after the original trigger goes away.

Q: What is deadline propagation, and why is it better than a fixed timeout per call?
A: Each request carries its remaining time budget down the chain, so a call with 50 ms left doesn't start a 5 s database query. Work nobody will wait for is skipped, and expired requests can be rejected at once.

Q: A service is slow because every request opens a fresh connection. What's the fix, and why is it not a micro-optimisation?
A: Pool and reuse connections. Setup costs about three round trips — 150 ms on a 50 ms link, three times the request itself.
```

## What to carry forward

- **Round trips dominate, not bytes.** Count RTTs per user action; that is your latency budget.
- A cold HTTPS connection costs **3 extra round trips**. Pool connections.
- **Slow start** means the first ~14 KB is one RTT and everything after costs more.
- **BDP** explains why long-distance links underperform: not enough data in flight.
- Head-of-line blocking exists at the HTTP, TCP, and queue-partition layers — identify which one you have before fixing it.
- **Retries without jitter, budgets, and deadline propagation cause outages** rather than preventing them.
