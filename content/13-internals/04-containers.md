---
title: Inside a Container — Where Did My File Go?
summary: Follow a Linux process from image layers to a writable filesystem, then replace the container.
difficulty: Medium
scope: Internals
tags: [docker, linux, namespace, cgroup, container, image]
prereqs: [http, concurrency-and-the-os]
unlocks: Ask which resources a process sees, what budget it has and which storage survives replacement. Each question points to a different mechanism.
---

:::predict Guess first
Two copies of the shop run on one Linux machine. Both report PID 1 and listen on port 8080. Why can both start?
:::

## Start with a process

The browser's GET reaches a shop server. On a Linux host the server can be an ordinary process executing instructions on the host CPU and asking the host kernel to open files or send bytes. A container runtime sets up a particular environment before starting it.

Imagine two separately launched containers with private PID and network namespaces.

| View | First shop | Second shop |
| --- | --- | --- |
| PID seen on host | 4210 | 4277 |
| PID seen inside | 1 | 1 |
| Listen address inside | 0.0.0.0:8080 | 0.0.0.0:8080 |
| Published host port | 9001 | 9002 |

A **namespace** changes what a process can see. A PID namespace provides its own process numbering. A network namespace provides interfaces, routes and a space for sockets. Publishing the same port twice on the same host address would still collide under ordinary exclusive binding. In a Kubernetes Pod, containers normally share a network namespace, so they also need to coordinate ports.

## Build a filesystem for each copy

An image packages files in read-only layers plus configuration such as the default command. With a typical overlay filesystem, both containers can read the same underlying image files. Each has its own writable layer.

```text
Shop A sees /app/price.txt          Shop B sees /app/price.txt
          │                                    │
  writable A: $14                       writable B: empty
          └────────── image layer: $12 ────────┘
```

The first edit in A can cause a **copy-up**. The filesystem copies the file into A's upper layer and applies the write there. B still sees $12. Remove A and start a replacement from the same image. The new upper layer starts empty, so the replacement sees $12 again.

:::exercise Decide where to write
The shop generates thumbnails and accepts original product photos. Which files can live in the writable layer?

Disposable thumbnails can be regenerated if originals are safe. Store originals in durable storage such as an object store. A mounted volume can outlive one container, but its availability on another machine depends on the storage behind it.
:::

## Why the shop slows down on an idle machine

Visibility and resource budgets solve different problems. Linux **control groups**, or cgroups, can account for and limit CPU and memory. Suppose the shop gets 50 ms of CPU time per 100 ms period. A single busy thread could use its budget halfway through the period, then wait for replenishment even with a spare core. Two busy threads on separate cores could spend that budget in 25 ms of wall time.

A memory limit behaves differently. When reclaim cannot free enough memory, the kernel can kill a process in the group. Look for throttling counters when latency spikes periodically and memory events when a process disappears.

## Try a replacement

With Docker installed, run these commands. The first run may download the Alpine image. Each command starts a fresh disposable container.

```bash
docker run --rm alpine sh -c 'echo 14 > /tmp/price && cat /tmp/price'
docker run --rm alpine sh -c 'cat /tmp/price || echo "Fresh layer"'
```

The second command reports the missing file. On a Mac, Docker Desktop runs these Linux processes inside a Linux virtual machine. The shared kernel in this example belongs to that VM.

Who starts the replacement when nobody is at the terminal? Follow [Kubernetes](kubernetes.html).

[Read the original documentation](https://docs.docker.com/engine/security/)

## Check yourself

```recall
Q: How can two host processes both see PID 1?
A: Each can be the first process in a separate PID namespace.

Q: Why can two separate containers both bind to 8080?
A: They can have independent network namespaces.

Q: What does copy-up do?
A: It copies a lower-layer file into a private writable layer for modification.

Q: Which layer disappears when a container is removed?
A: Its private writable layer.

Q: How fast can two cores spend 50 ms of CPU budget?
A: In 25 ms of wall time if both run continuously.
```

## What to carry forward

Ask which resources a process sees, what budget it has and which storage survives replacement. Each question points to a different mechanism.
