---
layout: home
title: nvecd - In-memory co-occurrence and vector search server
titleTemplate: false
description: nvecd ranks items by what was acted on together and by vector similarity, and blends both in one query. An in-memory server for recommendations.

hero:
  name: "nvecd"
  text: "What goes with this item, and what resembles it"
  tagline: One in-memory server keeps two signals about the same items, the events that tie them together and the vectors you assign them, and answers a query from either one or from both blended into one ranking.
  actions:
    - theme: brand
      text: View on GitHub
      link: https://github.com/libraz/nvecd
    - theme: alt
      text: Get started
      link: /docs/getting-started

features:
  - icon:
      src: /icons/share-2.svg
    title: Co-occurrence from events
    details: Ranks items by what was acted on together, from the first event, with no embedding model and no training step.
  - icon:
      src: /icons/compass.svg
    title: Vector search
    details: Finds the items nearest to a stored item or to a query vector. Vectors are optional and can be added later; nvecd stores them but does not produce them.
  - icon:
      src: /icons/merge.svg
    title: Fusion in one query
    details: Blends both rankings by a fixed weight or by each item's data density, so a new item is ranked mostly by its vector and a well-observed one mostly by its behaviour.
  - icon:
      src: /icons/clock.svg
    title: Decay and deletion
    details: Events carry a timestamp and age out. CTXDEL forgets a context and takes its contribution back out; ITEMDEL removes an item from every store.
  - icon:
      src: /icons/hard-drive.svg
    title: Persistence and replication
    details: Snapshots and a write-ahead log make a restart recoverable, and read replicas serve queries from a full copy of the primary.
  - icon:
      src: /icons/plug.svg
    title: Text protocol, HTTP and C/C++
    details: A line-based text protocol over TCP, a JSON API over HTTP, a C++ and C client library, and nvecd-cli.
---

<BehaviorReplay />

## How it fits

nvecd runs as one process beside your application. The application writes what happened (`EVENT`) and, when it has them, what items look like (`VECSET`), and asks for rankings (`SIM`, `SIMV`, `REC`, `TOP`). Everything is served from memory; snapshots and a write-ahead log on local disk make a restart recoverable.

<DocDiagram name="deployment-topology" alt="An application writes events and vectors to one nvecd process and reads rankings back; the process persists to local disk and can stream its write-ahead log to read replicas." />

## Quick Start

### Install {.qs-step}

RPM packages (Enterprise Linux 9 and 10) and DEB packages (Ubuntu 22.04 and 24.04) for `x86_64` and `aarch64` are attached to each [release](https://github.com/libraz/nvecd/releases). The container image `ghcr.io/libraz/nvecd` covers `linux/amd64` and `linux/arm64`.

::: code-group

```bash [Package]
sudo dnf install ./nvecd-0.9.0-1.el9.x86_64.rpm     # or: sudo apt install ./nvecd_0.9.0-1.noble_amd64.deb
sudo cp /etc/nvecd/config.yaml.example /etc/nvecd/config.yaml
sudo systemctl enable --now nvecd
```

```bash [Docker]
docker run -d -p 11017:11017 -v "$PWD/config.yaml:/etc/nvecd/config.yaml:ro" -v nvecd-data:/var/lib/nvecd ghcr.io/libraz/nvecd:0.9.0
```

```bash [Source]
git clone https://github.com/libraz/nvecd.git
cd nvecd
make                 # produces build/bin/nvecd, build/bin/nvecd-cli and build/lib/libnvecdclient
sudo make install    # optional: installs under /usr/local
```

:::

::: warning Network allowlist
The container listens on `0.0.0.0` but admits only loopback clients until you mount a configuration that sets `network.allow_cidrs`. See [Installation](/docs/installation).
:::

### Start the server {.qs-step}

From a source build, point the example configuration's snapshot directory somewhere writable and start the server:

```bash
sed 's|/var/lib/nvecd/snapshots|/tmp/nvecd-data|' examples/config.yaml > /tmp/nvecd.yaml
./build/bin/nvecd -c /tmp/nvecd.yaml         # listening on 127.0.0.1:11017
```

### Record events, then ask {.qs-step}

What was acted on together. No vectors involved:

```bash
./build/bin/nvecd-cli -p 11017 EVENT alice ADD widget 100
./build/bin/nvecd-cli -p 11017 EVENT alice ADD gasket 80
./build/bin/nvecd-cli -p 11017 EVENT bob   ADD widget 100
./build/bin/nvecd-cli -p 11017 EVENT bob   ADD flange 95

./build/bin/nvecd-cli -p 11017 SIM widget 10 mode=events
# (2 results)
# 1) flange (score: 9500.0000)
# 2) gasket (score: 8000.0000)
```

### Add vectors and blend {.qs-step}

Give the same items vectors, and content similarity becomes available too:

```bash
./build/bin/nvecd-cli -p 11017 VECSET widget 0.10 0.20 0.30 0.40
./build/bin/nvecd-cli -p 11017 VECSET gasket 0.15 0.18 0.32 0.41

./build/bin/nvecd-cli -p 11017 SIM widget 10 mode=fusion
# (2 results)
# 1) gasket (score: 0.5972)
# 2) flange (score: 0.4000)
```

The fusion query reorders the first answer because `gasket` gained a vector and `flange` has none. [Getting started](/docs/getting-started) walks through a longer session and explains each score.

## What it is not

- **No embeddings.** nvecd stores and searches vectors; it does not produce them. Encode items with whatever model you already use and send the result with `VECSET`.
- **One writable node.** The dataset lives in the memory of one process. [Replicas](/docs/replication) serve reads from a full copy, but writes go to the primary only. There is no sharding and no cross-node query.
- **Memory-resident.** Nothing is served from disk, and a dataset larger than RAM is out of scope.
- **No model serving.** Ranking is a weighted merge of two score lists, not an inference step.

nvecd is pre-1.0: the wire protocol and the configuration keys can still change between versions.
