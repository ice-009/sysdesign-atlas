---
title: How HTTP Works — A Page With No Response Body
summary: Read a real request shape, follow a cached product across three visits, and diagnose a stale price.
difficulty: Medium
scope: Internals
tags: [http, browser, headers, etag, caching, http2, http3]
prereqs: [tls]
unlocks: Distinguish a fresh cache hit, a validation round trip and a full download. Read the status and request headers together.
---

:::predict Guess first
Your browser shows a complete product page. The network panel says 304 and zero response body bytes. Where did the page come from?
:::

## What crossed the wire?

On a first visit the browser asks the shop for a representation of product 42. Here is the HTTP/1.1 text form, shown after decryption. A blank line separates headers from a possible body.

```http
GET /products/42 HTTP/1.1
Host: shop.example
Accept: text/html

```

GET describes the operation. The path names the resource on that host. Accept tells the server which formats the browser understands. The same product might also have a JSON representation for an app.

```http
HTTP/1.1 200 OK
Content-Type: text/html
Content-Length: 17
Cache-Control: max-age=60
ETag: "p42-v7"
Vary: Accept

<h1>Tea $12</h1>
```

Assume one trailing line feed in the body. The status reports the result. Content-Type tells the browser to parse HTML. As it parses a larger page, it discovers stylesheets, scripts and images, each of which may trigger another request. A page load can involve dozens of independent HTTP exchanges.

## Three visits, one body

Suppose the response starts with age zero and the user navigates normally, with caching enabled. The server gives each version of the HTML an opaque identifier called an **ETag**. Vary tells a cache to consider Accept when matching this response.

| Visit | Decision | Bytes for the HTML body |
| --- | --- | --- |
| 0 s | Miss. Fetch and store the 200 response. | 17 |
| 20 s | Fresh. Reuse the local copy. | 0 over the network |
| 75 s | Stale. Ask if the stored version still matches. | Depends on the reply |

At 75 seconds the browser can send a conditional request.

```http
GET /products/42 HTTP/1.1
Host: shop.example
Accept: text/html
If-None-Match: "p42-v7"

```

If the selected version still matches, the server can reply:

```http
HTTP/1.1 304 Not Modified
ETag: "p42-v7"
Cache-Control: max-age=60
Vary: Accept

```

The cache updates its stored metadata and supplies the old body. That explains the complete page. The 304 saved body bytes but still cost a round trip. If the price changed and the ETag changed with it, the server returns a new 200 with the updated body.

:::exercise The price changed at second 10
At second 20 the browser still shows $12. Would adding a better ETag fix this?

The cache considers the response fresh for 60 seconds, so the server never sees that visit. Require validation before reuse with no-cache if the displayed price must be checked each time. Use no-store when the response must stay out of HTTP caches. Recheck the price at checkout regardless.
:::

## What changes in HTTP/2 and HTTP/3?

The readable lines above describe HTTP/1.1. HTTP/2 encodes fields and data into binary frames on streams sharing a TCP connection. HTTP/3 carries HTTP streams over QUIC. The method, status and validation decision still mean the same thing. A lost TCP segment can delay data for many HTTP/2 streams. QUIC can deliver other streams while the affected stream waits for missing bytes.

## See it yourself

Open a browser's Network panel with caching enabled. Visit a page, select the document and look for Cache-Control and ETag. Navigate away and back through a normal link. Compare a local cache hit with a response that has a network timing entry. A forced reload can change cache behavior.

Where did the first 200 come from? Step into [the container running the shop](containers.html).

[Read the original documentation](https://www.rfc-editor.org/rfc/rfc9111)

## Check yourself

```recall
Q: What separates HTTP/1.1 headers from the body?
A: A blank line.

Q: How does a cache use Vary: Accept?
A: It considers the request's Accept field when selecting a stored response.

Q: What does If-None-Match carry here?
A: The ETag of the stored version.

Q: Where does the body come from after a 304?
A: The matching stored response in the cache.

Q: Which saves a round trip, a fresh local hit or a 304?
A: The fresh local hit. A 304 still needs a network exchange.

Q: What does no-cache require?
A: Successful validation before the cached response can be reused.
```

## What to carry forward

Distinguish a fresh cache hit, a validation round trip and a full download. Read the status and request headers together.
