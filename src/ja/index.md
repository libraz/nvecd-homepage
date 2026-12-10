---
layout: page
title: nvecd - 共起とベクトル検索を 1 つにまとめたインメモリサーバー
titleTemplate: false
description: nvecd は、ユーザーの行動から「一緒に選ばれるアイテム」を、ベクトルから「内容が似ているアイテム」を求め、1 回のクエリで 1 つのランキングにまとめるインメモリサーバーです。MIT ライセンスで公開しています。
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

<p class="nv-eyebrow">試す</p>

<h2 id="try-it" class="nv-h2">バイナリかコンテナを 1 つ動かして、コマンドを打つだけ</h2>

### インストール {.nv-step}

各[リリース](https://github.com/libraz/nvecd/releases)に、`x86_64` と `aarch64` 向けの RPM パッケージ（Enterprise Linux 9 と 10）と DEB パッケージ（Ubuntu 22.04 と 24.04）を添付しています。コンテナイメージ `ghcr.io/libraz/nvecd` は `linux/amd64` と `linux/arm64` に対応しています。

::: code-group

```bash [パッケージ]
sudo dnf install ./nvecd-0.9.0-1.el9.x86_64.rpm     # または: sudo apt install ./nvecd_0.9.0-1.noble_amd64.deb
sudo cp /etc/nvecd/config.yaml.example /etc/nvecd/config.yaml
sudo systemctl enable --now nvecd
```

```bash [Docker]
docker run -d -p 11017:11017 -v "$PWD/config.yaml:/etc/nvecd/config.yaml:ro" -v nvecd-data:/var/lib/nvecd ghcr.io/libraz/nvecd:0.9.0
```

```bash [ソース]
git clone https://github.com/libraz/nvecd.git
cd nvecd
make                 # build/bin/nvecd、build/bin/nvecd-cli、build/lib/libnvecdclient ができる
sed 's|/var/lib/nvecd/snapshots|/tmp/nvecd-data|' examples/config.yaml > /tmp/nvecd.yaml
./build/bin/nvecd -c /tmp/nvecd.yaml         # 127.0.0.1:11017 で待ち受ける
```

:::

::: warning 接続を許可するネットワーク
コンテナは `0.0.0.0` で待ち受けますが、`network.allow_cidrs` を設定した設定ファイルをマウントするまでは、ループバックからの接続しか受け付けません。[インストール](/ja/docs/installation)を参照してください。
:::

### 行動を記録して、問い合わせる {.nv-step}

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

### ベクトルを足して、混ぜる {.nv-step}

```bash
nvecd-cli -p 11017 VECSET widget 0.10 0.20 0.30 0.40
nvecd-cli -p 11017 VECSET gasket 0.15 0.18 0.32 0.41

nvecd-cli -p 11017 SIM widget 10 mode=fusion
# (2 results)
# 1) gasket (score: 0.5972)
# 2) flange (score: 0.4000)
```

`gasket` が 1 位に上がるのは、`widget` に近いベクトルを持ったからです。`flange` にはベクトルがありません。もう少し長いセッションと各スコアの読み方は[クイックスタート](/ja/docs/getting-started)にあります。

</section>

<section class="nv-sec nv-talk" aria-labelledby="talk-to-it">

<p class="nv-eyebrow">接続方法</p>

<h2 id="talk-to-it" class="nv-h2">手元の言語や環境に合う方法でつなぐ</h2>

<p class="nv-sec__intro">同じクエリを 5 通りの方法で送る例です。TCP のテキストプロトコルはポート 11017 で待ち受けます。HTTP の JSON API は、<code>api.http.enabled</code> を設定するとポート 8080 で待ち受けます。C++ と C のクライアントライブラリと <code>nvecd-cli</code> は、同じソースからビルドされます。</p>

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

<p class="nv-sec__more"><a href="/ja/docs/protocol">TCP プロトコル</a> · <a href="/ja/docs/http-api">HTTP API</a> · <a href="/ja/docs/client-library">クライアントライブラリ</a></p>

</section>

<LandingFacts />

<section class="nv-sec nv-band is-ink nv-limits" aria-labelledby="limits">

<p class="nv-eyebrow">制約</p>

<h2 id="limits" class="nv-h2">nvecd がしないこと</h2>

- **埋め込みは作りません。** nvecd はベクトルを保存して検索するだけです。アイテムのベクトル化は手元のモデルで行い、結果を `VECSET` で送ってください。
- **書き込めるのは 1 台だけです。** データは 1 つのプロセスのメモリにあります。[レプリカ](/ja/docs/replication)は全データの複製から読み取りに答えますが、書き込みはプライマリだけが受け付けます。シャーディングも、ノードをまたぐクエリもありません。
- **データはメモリに置きます。** ディスクから直接答えることはなく、メモリに収まらない規模のデータは対象外です。
- **モデルの推論はしません。** 順位は 2 つのスコア一覧を重みづけして合わせたもので、推論の結果ではありません。
- **1.0 未満です。** 通信プロトコルと設定キーは、バージョン間で変わることがあります。

</section>

<LandingNext />

</div>
