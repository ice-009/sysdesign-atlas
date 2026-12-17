---
title: DNS — Why Two People Reach Different Servers
summary: Trace a cold lookup and predict exactly who still reaches the old address after a migration.
difficulty: Medium
scope: Internals
tags: [dns, browser, resolver, ttl, internet]
prereqs: [networking]
unlocks: Explain a split migration by drawing a separate expiry clock for each resolver. Check for reused connections before blaming DNS.
---

:::predict Guess first
At noon you move a site to a new IP. At 12:03 your phone sees the new site and your laptop sees the old one. Which device is wrong?
:::

## What the browser needs

Open **https://shop.example/products/42**. The browser needs an address for the host before it can make a fresh connection. The resolver gets a question about shop.example. The path and product number stay with the browser. We'll use this fictional shop throughout the track.

An A record gives an IPv4 address. An AAAA record gives an IPv6 address. A browser may request both and race connection attempts. For now suppose the shop has one A record.

## Who actually knows the answer?

Imagine an empty cache and a delegated example zone. The machine asks a **recursive resolver** to find the answer. The resolver can follow referrals on your behalf. Here is the simplified lookup for a shop that delegates its own zone.

```text
Browser → resolver       Find the A record for shop.example
Resolver → root          Who serves example?
Resolver → example       Who serves shop.example?
Resolver → shop.example  What is your A record?
Resolver ← shop.example  192.0.2.10, TTL 300 seconds
Browser  ← resolver      192.0.2.10
```

The root gives a referral to the next set of nameservers. The **authoritative** server for the shop publishes the final answer. The resolver can cache each referral separately. Even if the shop address expires, it may already know where to ask for a new one.

## A five-minute mystery

The old record has a time to live (TTL) of 300 seconds. Assume ordinary caching, no stale serving, and fresh connections.

| Time | Event | Result |
| --- | --- | --- |
| 11:59:30 | Office resolver asks | Old address cached until 12:04:30 |
| 12:00:00 | Operator changes the record | Authority now returns 192.0.2.20 |
| 12:03:00 | Laptop asks the office resolver | Old address, 90 seconds left |
| 12:03:00 | Phone asks a cold mobile resolver | New address |
| 12:04:31 | Office resolver gets another query | It can fetch the new address |

Both devices received valid answers. A cache hit at 12:03 carries the **remaining** lifetime. Otherwise a popular name could stay stale forever.

:::exercise Plan the cutover
You want a 30-second TTL at noon. The old TTL is one hour. When should you lower it?

Publish the shorter TTL by 11:00, allowing extra margin for the authoritative servers to agree. A resolver that cached the old answer at 10:59 can keep it until 11:59. Keep the old service alive during the transition too. Existing connections can outlive a DNS record.
:::

## Try it on a real name

Run this twice on a connected Mac. The number before IN is the remaining TTL in seconds. Different upstream caches or a refresh may give you different numbers.

```bash
dig example.com A +noall +answer
```

A response with an address tells you where to try connecting. How can the browser tell who answered? Continue to [TLS](tls.html).

[Read the original documentation](https://www.rfc-editor.org/rfc/rfc1034)

## Check yourself

```recall
Q: What part of a URL goes into an A query?
A: The hostname. The path and query string stay out of the DNS question.

Q: Who follows referrals for a typical browser?
A: A recursive resolver.

Q: Who publishes the answer for a zone?
A: Its authoritative nameservers.

Q: What TTL is left 210 seconds into a 300-second record?
A: 90 seconds, assuming no refresh.

Q: Why keep the old server alive after the TTL expires?
A: Existing connections can continue using it without another lookup.
```

## What to carry forward

Explain a split migration by drawing a separate expiry clock for each resolver. Check for reused connections before blaming DNS.
