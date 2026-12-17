---
title: TLS — How a Browser Recognizes a Server
summary: Follow a TLS 1.3 handshake and see why copying a public certificate cannot impersonate the shop.
difficulty: Medium
scope: Internals
tags: [tls, https, certificates, encryption]
prereqs: [dns]
unlocks: Separate key agreement, identity verification and HTTP. Identify every TLS endpoint when reasoning about who can see a request.
---

:::predict Guess first
The shop sends every visitor a copy of its certificate. What stops someone from putting that same file on another server?
:::

## An address and a name

The resolver gave us 192.0.2.20. We still expect **shop.example**. Suppose the new machine serves a perfectly valid certificate for images.example. A browser checking the requested hostname will reject that connection even if both services belong to the same company.

Follow a fresh TLS 1.3 connection over TCP with server authentication, no resumption and a compatible key share on the first attempt.

## Two jobs in one handshake

```text
Browser                                    Shop
ClientHello + temporary key share  ──────►
                                   ◄────── ServerHello + temporary key share
            Both sides derive handshake keys
                                   ◄────── EncryptedExtensions
                                   ◄────── Certificate, CertificateVerify
                                   ◄────── Finished
Finished                           ──────►
Encrypted HTTP request             ──────►
```

**Agree on a secret.** Each side generates a temporary private value and sends a public share. Each combines its own private value with the other side's share. The math produces the same secret on both ends. TLS derives separate keys for each direction and phase from the secret and the handshake transcript.

**Prove who took part.** An impostor could negotiate a fresh secret too. The browser checks the certificate chain against its trusted roots, checks validity dates and matches the requested hostname. Then it verifies CertificateVerify, a signature over a context and the handshake transcript hash. A copied certificate contains the public key. Producing a fresh signature requires the corresponding private key.

The Finished messages authenticate the transcript using keys derived during this handshake. A change to an earlier message can leave the two sides with different transcripts and cause verification to fail.

## Where did the 80 milliseconds go?

Assume DNS is done, a 40 ms round trip, negligible computation and no packet loss. TCP setup costs about 40 ms. The TLS flight above costs another 40 ms. The browser sends its first HTTP request at roughly 80 ms. The first response byte arrives around 120 ms plus server work. Reusing a connection can save the first 80 ms.

:::exercise Find the boundary
The shop uses a CDN. The edge presents the correct certificate and returns an HTTP 502. Can you conclude the browser failed its TLS handshake?

The browser received an HTTP response over HTTPS, so its connection to the edge succeeded. The edge might have failed to establish a separate TLS connection to the origin. Check the edge's upstream error before changing the public certificate.
:::

## Who can read the product number?

A network observer can see addresses and traffic timing. The TLS endpoint can read the decrypted request, including the path. When a CDN terminates TLS, it sees that path even if it opens another encrypted connection to the shop. Follow the decrypted message in [HTTP](http.html).

[Read the original documentation](https://www.rfc-editor.org/rfc/rfc8446)

## Check yourself

```recall
Q: Which name should the certificate cover?
A: The hostname the browser requested, here shop.example.

Q: Why does a copied certificate fall short?
A: It lacks the private key needed to sign this handshake.

Q: What do the temporary key shares enable?
A: Both ends derive a shared secret without transmitting that secret.

Q: What does Finished check?
A: The handshake transcript using a key derived for that handshake.

Q: At 40 ms RTT, how much setup can a reused connection save here?
A: About 80 ms for the TCP and TLS round trips.
```

## What to carry forward

Separate key agreement, identity verification and HTTP. Identify every TLS endpoint when reasoning about who can see a request.
