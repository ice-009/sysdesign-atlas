---
title: How Kubernetes Works — The Missing Pod
summary: Trace a Deployment from a desired replica count to live traffic and reconstruct a recovery one event at a time.
difficulty: Medium
scope: Internals
tags: [kubernetes, k8s, pod, deployment, service, readiness, scheduling]
prereqs: [containers]
unlocks: Track desired replicas, running processes and ready endpoints separately. Budget enough spare capacity for the time it takes a replacement to serve traffic.
---

:::predict Guess first
The dashboard shows three running Pods. Only two receive new requests. Why might restarting the third make the problem worse?
:::

## Give the shop a target

A **Pod** is the unit Kubernetes schedules onto a machine, called a node. Our Pod runs the shop server on port 8080. We want three interchangeable copies. We also need a stable way to reach them as their IP addresses change.

A Deployment describes the desired replicas and a template for creating Pods. A Service selects Pods by label and gives callers a stable destination. Here are the relevant fields from the two objects, with unrelated fields omitted.

```yaml
# Deployment excerpt
spec:
  replicas: 3
  selector:
    matchLabels:
      app: shop
  template:
    metadata:
      labels:
        app: shop
    spec:
      containers:
        - name: shop
          image: registry.example/shop:v7
          readinessProbe:
            httpGet:
              path: /ready
              port: 8080
---
# Service excerpt
spec:
  selector:
    app: shop
  ports:
    - port: 80
      targetPort: 8080
```

The link is the label **app: shop**. The Service can select matching Pods regardless of which Deployment created them. A typo in that label can leave a healthy process unreachable through the Service.

## Who turns the declaration into a process?

1. The API server accepts the validated Deployment and persists cluster state in etcd.
2. The Deployment controller manages a ReplicaSet for this template. Its controller sees a shortfall and creates Pod objects.
3. The scheduler finds nodes that satisfy each Pod's constraints and resource requests, scores candidates and records a binding.
4. The kubelet on each chosen node works with the container runtime to start the Pod. The runtime pulls missing image layers. Networking gives the Pod an address.
5. The kubelet checks readiness. The EndpointSlice controller tracks matching backends and their readiness for the Service. The cluster's networking implementation uses this information to route traffic.

Each participant watches state and acts on a difference it understands. This is **reconciliation**. If the scheduler pauses, a Pod can exist in the API without any machine running it yet.

## Follow one GET

Assume an external reverse proxy terminates HTTPS and connects to the shop through a normal ClusterIP Service. Your cluster might implement forwarding with kube-proxy or another data plane.

```text
Browser → public proxy → shop Service IP:80 → Pod B:8080
                               ↑
                      forwarding rules
                               ↑
                   EndpointSlices for shop
```

The proxy opens a connection to the Service address. Forwarding rules direct that connection to a backend. The scheduler and API server stay out of the request path. If the proxy reuses the connection, many HTTP requests may reach the same Pod.

## Replay the disappearance of Pod B

Assume a steady Deployment, no rollout, and ordinary readiness filtering. Times are illustrative. Different controllers can observe events in different orders.

| Time | What happened | Eligible backends after propagation |
| --- | --- | --- |
| 0 s | A, B and C are ready | A, B, C |
| 1 s | B is deleted and starts terminating | A, C |
| 2 s | ReplicaSet creates D | A, C |
| 5 s | D is running and loading its catalog | A, C |
| 12 s | D passes readiness | A, C, D |

That seven-second warm-up explains the opening puzzle. A **readiness** failure can keep a Pod out of normal traffic while its process continues working. A **liveness** failure can cause a container restart. Using the same impatient check for both can repeatedly erase warm-up progress. A startup probe can give a slow process time to initialize before the other probes run.

A process crash is another case. The kubelet can restart the container inside the existing Pod under its restart policy. Deleting the Pod leads to a replacement with a new identity. Neither action moves an in-flight request to another connection.

:::exercise Does self-healing prevent an outage?
Each ready Pod handles 100 requests per second. The shop receives 240 per second. How much work accumulates over 10 seconds with two ready Pods?

Capacity drops to 200 per second. With an unlimited queue, 400 requests accumulate. Once all three are back, only 60 requests per second are available to drain the queue. Recovery takes another 6.7 seconds. Real callers may time out first.
:::

## Inspect the evidence

If you have a cluster with this shop in the current namespace, these read-only commands show three views of the same incident.

```bash
kubectl get pods -l app=shop -o wide
kubectl describe deployment shop
kubectl get endpointslices -l kubernetes.io/service-name=shop -o yaml
```

Compare Pod IPs with endpoint addresses and ready conditions. If no addresses match, inspect labels. If addresses match but readiness is false, inspect the probe and application startup. If all are ready, check the Service target port and whether the process listens on the Pod interface.

We've followed the same product request from a hostname to a process. To decide how many replicas to provision for a failure, continue to [load balancing](../02-building-blocks/load-balancing.html).

[Read the original documentation](https://kubernetes.io/docs/concepts/services-networking/endpoint-slices/)

## Check yourself

```recall
Q: What does the Deployment controller manage for a Pod template?
A: A ReplicaSet whose controller maintains the requested replicas.

Q: Who chooses a node and who starts containers there?
A: The scheduler selects the node. Its kubelet works with the runtime to start containers.

Q: How does a Service find matching Pods?
A: Its selector matches Pod labels in the same namespace.

Q: How can a Pod be Running but receive no normal Service traffic?
A: Its readiness check may still be failing.

Q: Which component schedules each HTTP request?
A: The Kubernetes scheduler only places Pods. The data plane forwards connections and a proxy may distribute requests.

Q: Why can latency stay high after the third Pod returns?
A: Accumulated work drains only at the spare capacity above incoming traffic.
```

## What to carry forward

Track desired replicas, running processes and ready endpoints separately. Budget enough spare capacity for the time it takes a replacement to serve traffic.
