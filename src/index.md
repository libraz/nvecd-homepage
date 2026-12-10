---
layout: page
title: nvecd - In-memory co-occurrence and vector search server
titleTemplate: false
description: nvecd is an in-memory server for recommendations. Send it user events and, optionally, item vectors; it blends "chosen together" and "similar" into one ranking.
sidebar: false
aside: false
pageClass: nv-landing-page
---

<div class="vp-doc nv-landing">

<LandingHero />

<LandingUseCases />

<LandingLanes />

<LandingColdStart />

<section class="nv-sec nv-try" aria-labelledby="try-it">

<p class="nv-eyebrow">Try it</p>

<h2 id="try-it" class="nv-h2">One binary or one container, then four commands</h2>

### Install {.nv-step}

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
sed 's|/var/lib/nvecd/snapshots|/tmp/nvecd-data|' examples/config.yaml > /tmp/nvecd.yaml
./build/bin/nvecd -c /tmp/nvecd.yaml         # listening on 127.0.0.1:11017
```

:::

::: warning Network allowlist
The container listens on `0.0.0.0` but admits only loopback clients until you mount a configuration that sets `network.allow_cidrs`. See [Installation](/docs/installation).
:::

### Record what happened, then ask {.nv-step}

```bash
nvecd-cli -p 11017 EVENT alice ADD widget 100
nvecd-cli -p 11017 EVENT alice ADD gasket 80
nvecd-cli -p 11017 EVENT bob   ADD widget 100
nvecd-cli -p 11017 EVENT bob   ADD flange 95

nvecd-cli -p 11017 SIM widget 10 mode=events
# (2 results)
# 1) flange (score: 9500.0000)
# 2) gasket (score: 8000.0000)
```

### Add vectors and blend {.nv-step}

```bash
nvecd-cli -p 11017 VECSET widget 0.10 0.20 0.30 0.40
nvecd-cli -p 11017 VECSET gasket 0.15 0.18 0.32 0.41

nvecd-cli -p 11017 SIM widget 10 mode=fusion
# (2 results)
# 1) gasket (score: 0.5972)
# 2) flange (score: 0.4000)
```

`gasket` moves to the top because it gained a vector close to `widget`'s, and `flange` has none. [Getting started](/docs/getting-started) walks through a longer session and explains each score.

</section>

<section class="nv-sec nv-talk" aria-labelledby="talk-to-it">

<p class="nv-eyebrow">Interfaces</p>

<h2 id="talk-to-it" class="nv-h2">Talk to it from whatever your stack speaks</h2>

<p class="nv-sec__intro">The same query five ways. The TCP text protocol listens on port 11017. The HTTP JSON API listens on 8080 once <code>api.http.enabled</code> is set. The C++ and C client library and <code>nvecd-cli</code> are built from the same source.</p>

::: code-group

```bash [TCP]
printf 'SIM widget 10 mode=fusion\n' | nc 127.0.0.1 11017
# OK RESULTS 2
# gasket 0.5972
# flange 0.4000
# END
```

```bash [HTTP]
curl -X POST http://127.0.0.1:8080/sim \
  -H 'Content-Type: application/json' \
  -d '{"id": "widget", "top_k": 10, "mode": "fusion"}'
```

```cpp [C++]
auto results = client.Sim("widget", 10, SearchMode::kFusion);
for (const auto& item : results->results) {
  std::cout << item.id << ' ' << item.score << '\n';
}
```

```c [C]
NvecdSearchResponse_C* result = NULL;
if (nvecdclient_sim(client, "widget", 10, NVECDCLIENT_MODE_FUSION, NULL, &result) == 0) {
  for (size_t i = 0; i < result->count; ++i) {
    printf("%s %.4f\n", result->results[i].id, result->results[i].score);
  }
  nvecdclient_free_search_response(result);
}
```

```bash [CLI]
nvecd-cli -p 11017 SIM widget 10 mode=fusion
# (2 results)
# 1) gasket (score: 0.5972)
# 2) flange (score: 0.4000)
```

:::

<p class="nv-sec__more"><a href="/docs/protocol">TCP protocol</a> · <a href="/docs/http-api">HTTP API</a> · <a href="/docs/client-library">Client library</a></p>

</section>

<LandingFacts />

<section class="nv-sec nv-band is-ink nv-limits" aria-labelledby="limits">

<p class="nv-eyebrow">Limits</p>

<h2 id="limits" class="nv-h2">What it does not do</h2>

- **No embeddings.** nvecd stores and searches vectors; it does not produce them. Encode items with whatever model you already use and send the result with `VECSET`.
- **One writable node.** The dataset lives in the memory of one process. [Replicas](/docs/replication) serve reads from a full copy, but writes go to the primary only. There is no sharding and no cross-node query.
- **Memory-resident.** Nothing is served from disk, and a dataset larger than RAM is out of scope.
- **No model serving.** Ranking is a weighted merge of two score lists, not an inference step.
- **Pre-1.0.** The wire protocol and the configuration keys can still change between versions.

</section>

<LandingNext />

</div>
