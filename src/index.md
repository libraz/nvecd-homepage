---
layout: page
title: nvecd - Recommendations from co-occurrence and vector search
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

<h2 id="try-it" class="nv-h2">One binary or one container, then three commands</h2>

### Install {.nv-step}

RPM packages (Enterprise Linux 9 and 10) and DEB packages (Ubuntu 22.04 and 24.04) for `x86_64` and `aarch64` are attached to each [release](https://github.com/libraz/nvecd/releases); `dnf` installs straight from the release URL, and `apt` needs the file downloaded first. The tabs show EL 9 on `x86_64` and Ubuntu 24.04 on `amd64`; [Installation](/docs/installation#install-from-a-package) has the line for every version and architecture. The container image `ghcr.io/libraz/nvecd` covers `linux/amd64` and `linux/arm64`.

::: code-group

```bash [EL 9]
# x86_64
sudo dnf install https://github.com/libraz/nvecd/releases/download/v0.9.0/nvecd-0.9.0-1.el9.x86_64.rpm
sudo cp /etc/nvecd/config.yaml.example /etc/nvecd/config.yaml
sudo systemctl enable --now nvecd   # nvecd-cli is now on PATH for the steps below
```

```bash [Ubuntu 24.04]
# amd64
curl -fLO https://github.com/libraz/nvecd/releases/download/v0.9.0/nvecd_0.9.0-1.noble_amd64.deb
sudo apt install ./nvecd_0.9.0-1.noble_amd64.deb
sudo cp /etc/nvecd/config.yaml.example /etc/nvecd/config.yaml
sudo systemctl enable --now nvecd   # nvecd-cli is now on PATH for the steps below
```

```bash [Docker]
docker run -d --name nvecd -p 11017:11017 ghcr.io/libraz/nvecd:0.9.0
# The image admits only clients inside the container, so run the steps below there:
# docker exec nvecd nvecd-cli -p 11017 EVENT alice ADD camera 100
```

```bash [Source]
git clone https://github.com/libraz/nvecd.git
cd nvecd
make CMAKE_OPTIONS="-DCMAKE_BUILD_TYPE=Release" configure   # an optimised build
make                 # produces build/bin/nvecd, build/bin/nvecd-cli and build/lib/libnvecdclient
sed 's|/var/lib/nvecd/snapshots|/tmp/nvecd-data|' examples/config.yaml > /tmp/nvecd.yaml
./build/bin/nvecd -c /tmp/nvecd.yaml         # listening on 127.0.0.1:11017; leave it running
# In a second terminal, in the same directory, put nvecd-cli on PATH for the steps below:
export PATH="$PWD/build/bin:$PATH"
```

:::

::: warning Reaching the container from the host
The image admits only loopback clients, so a connection from the host through the published port is refused with `NOPERM`. For a first try, `docker exec` is enough. To serve clients outside the container, mount a configuration that sets `network.allow_cidrs`, as [Docker deployment](/docs/docker-deployment#write-a-configuration) shows.
:::

### Record what happened, then ask {.nv-step}

```bash
nvecd-cli -p 11017 EVENT alice ADD camera 100
nvecd-cli -p 11017 EVENT alice ADD lens 80
nvecd-cli -p 11017 EVENT bob   ADD camera 100
nvecd-cli -p 11017 EVENT bob   ADD tripod 95

nvecd-cli -p 11017 SIM camera 10 mode=events
# (2 results)
# 1) tripod (score: 9500.0000)
# 2) lens (score: 8000.0000)
```

### Add vectors and blend {.nv-step}

```bash
nvecd-cli -p 11017 VECSET camera 0.10 0.20 0.30 0.40
nvecd-cli -p 11017 VECSET lens 0.15 0.18 0.32 0.41

nvecd-cli -p 11017 SIM camera 10 mode=fusion
# (2 results)
# 1) lens (score: 0.5972)
# 2) tripod (score: 0.4000)
```

`lens` moves to the top because it gained a vector close to `camera`'s, and `tripod` has none. With only two events candidates, min-max scaling sets the weaker one to 0, so `lens`'s 0.5972 comes entirely from its vector (0.6 × its cosine with `camera`) and `tripod`'s 0.4000 is the full events weight. [Getting started](/docs/getting-started) walks through a longer session and explains each score.

</section>

<section class="nv-sec nv-talk" aria-labelledby="talk-to-it">

<p class="nv-eyebrow">Interfaces</p>

<h2 id="talk-to-it" class="nv-h2">Talk to it from whatever your stack speaks</h2>

<p class="nv-sec__intro">The same query five ways. The TCP text protocol listens on port 11017. The HTTP JSON API listens on 8080 once <code>api.http.enabled</code> is set; it is off by default. Languages without a client library, such as Python, Go, Node or Java, use the HTTP API or the TCP protocol over a plain socket. The C++ and C client library and <code>nvecd-cli</code> are built from the same source.</p>

::: code-group

```bash [TCP]
printf 'SIM camera 10 mode=fusion\n' | nc 127.0.0.1 11017
# OK RESULTS 2
# lens 0.5972
# tripod 0.4000
# END
```

```bash [HTTP]
curl -X POST http://127.0.0.1:8080/sim \
  -H 'Content-Type: application/json' \
  -d '{"id": "camera", "top_k": 10, "mode": "fusion"}'
# {"count":2,"mode":"fusion","results":[{"id":"lens","score":0.5972},{"id":"tripod","score":0.4}],"status":"ok"}
```

```cpp [C++]
auto results = client.Sim("camera", 10, SearchMode::kFusion);
for (const auto& item : results->results) {
  std::cout << item.id << ' ' << item.score << '\n';
}
```

```c [C]
NvecdSearchResponse_C* result = NULL;
if (nvecdclient_sim(client, "camera", 10, NVECDCLIENT_MODE_FUSION, NULL, &result) == 0) {
  for (size_t i = 0; i < result->count; ++i) {
    printf("%s %.4f\n", result->results[i].id, result->results[i].score);
  }
  nvecdclient_free_search_response(result);
}
```

```bash [CLI]
nvecd-cli -p 11017 SIM camera 10 mode=fusion
# (2 results)
# 1) lens (score: 0.5972)
# 2) tripod (score: 0.4000)
```

:::

<p class="nv-sec__more"><a href="/docs/protocol">TCP protocol</a> · <a href="/docs/http-api">HTTP API</a> · <a href="/docs/client-library">Client library</a></p>

</section>

<LandingFacts />

<section class="nv-sec nv-band is-tint nv-limits" aria-labelledby="limits">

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
