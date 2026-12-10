---
layout: page
title: nvecd - 共起とベクトル検索で動くインメモリのレコメンドサーバー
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

各[リリース](https://github.com/libraz/nvecd/releases)に、`x86_64` と `aarch64` 向けの RPM パッケージ（Enterprise Linux 9 と 10）と DEB パッケージ（Ubuntu 22.04 と 24.04）を添付しています。`dnf` はリリースの URL から直接インストールでき、`apt` は先にファイルをダウンロードします。タブは `x86_64` の EL 9 と `amd64` の Ubuntu 24.04 の例です。ほかのバージョンとアーキテクチャのコマンドは[インストール](/ja/docs/installation#パッケージからインストールする)にあります。コンテナイメージ `ghcr.io/libraz/nvecd` は `linux/amd64` と `linux/arm64` に対応しています。

::: code-group

```bash [EL 9]
# x86_64
sudo dnf install https://github.com/libraz/nvecd/releases/download/v0.9.0/nvecd-0.9.0-1.el9.x86_64.rpm
sudo cp /etc/nvecd/config.yaml.example /etc/nvecd/config.yaml
sudo systemctl enable --now nvecd   # 以下の手順で使う nvecd-cli も PATH に入る
```

```bash [Ubuntu 24.04]
# amd64
curl -fLO https://github.com/libraz/nvecd/releases/download/v0.9.0/nvecd_0.9.0-1.noble_amd64.deb
sudo apt install ./nvecd_0.9.0-1.noble_amd64.deb
sudo cp /etc/nvecd/config.yaml.example /etc/nvecd/config.yaml
sudo systemctl enable --now nvecd   # 以下の手順で使う nvecd-cli も PATH に入る
```

```bash [Docker]
docker run -d --name nvecd -p 11017:11017 ghcr.io/libraz/nvecd:0.9.0
# イメージはコンテナ内からの接続だけを受け付けるので、以下の手順はコンテナ内で実行する:
# docker exec nvecd nvecd-cli -p 11017 EVENT user_a ADD camera 100
```

```bash [ソース]
git clone https://github.com/libraz/nvecd.git
cd nvecd
make CMAKE_OPTIONS="-DCMAKE_BUILD_TYPE=Release" configure   # 最適化ありでビルドする
make                 # build/bin/nvecd、build/bin/nvecd-cli、build/lib/libnvecdclient ができる
sed 's|/var/lib/nvecd/snapshots|/tmp/nvecd-data|' examples/config.yaml > /tmp/nvecd.yaml
./build/bin/nvecd -c /tmp/nvecd.yaml         # 127.0.0.1:11017 で待ち受ける。動かしたままにする
# 別のターミナルで同じディレクトリに移り、以下の手順で使う nvecd-cli を PATH に入れる:
export PATH="$PWD/build/bin:$PATH"
```

:::

::: warning ホストからコンテナに接続するには
イメージはループバックからの接続しか受け付けないため、公開したポートを通したホストからの接続は `NOPERM` で拒否されます。試すだけなら `docker exec` で足ります。コンテナの外のクライアントに使わせるには、`network.allow_cidrs` を設定した設定ファイルを、[Docker デプロイ](/ja/docs/docker-deployment#write-a-configuration)のとおりにマウントしてください。
:::

### 行動を記録して、問い合わせる {.nv-step}

```bash
nvecd-cli -p 11017 EVENT user_a ADD camera 100
nvecd-cli -p 11017 EVENT user_a ADD lens 80
nvecd-cli -p 11017 EVENT user_b ADD camera 100
nvecd-cli -p 11017 EVENT user_b ADD tripod 95

nvecd-cli -p 11017 SIM camera 10 mode=events
# (2 results)
# 1) tripod (score: 9500.0000)
# 2) lens (score: 8000.0000)
```

### ベクトルを足して、混ぜる {.nv-step}

```bash
nvecd-cli -p 11017 VECSET camera 0.10 0.20 0.30 0.40
nvecd-cli -p 11017 VECSET lens 0.15 0.18 0.32 0.41

nvecd-cli -p 11017 SIM camera 10 mode=fusion
# (2 results)
# 1) lens (score: 0.5972)
# 2) tripod (score: 0.4000)
```

`lens` が 1 位に上がるのは、`camera` に近いベクトルを持ったからです。`tripod` にはベクトルがありません。共起の候補が 2 件しかないので、min-max 正規化で弱いほうの `lens` はイベント側が 0 になります。`lens` の 0.5972 はすべてベクトル側（0.6 × `camera` とのコサイン類似度）、`tripod` の 0.4000 はイベント側の重みそのものです。もう少し長いセッションと各スコアの読み方は[クイックスタート](/ja/docs/getting-started)にあります。

</section>

<section class="nv-sec nv-talk" aria-labelledby="talk-to-it">

<p class="nv-eyebrow">接続方法</p>

<h2 id="talk-to-it" class="nv-h2">手元の言語や環境に合う方法でつなぐ</h2>

<p class="nv-sec__intro">同じクエリを 5 通りの方法で送る例です。TCP のテキストプロトコルはポート 11017 で待ち受けます。HTTP の JSON API は、<code>api.http.enabled</code> を設定するとポート 8080 で待ち受けます。既定では無効です。クライアントライブラリのない言語（Python、Go、Node、Java など）からは、HTTP API か、素のソケット上の TCP プロトコルを使います。C++ と C のクライアントライブラリと <code>nvecd-cli</code> は、同じソースからビルドされます。</p>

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

<p class="nv-sec__more"><a href="/ja/docs/protocol">TCP プロトコル</a> · <a href="/ja/docs/http-api">HTTP API</a> · <a href="/ja/docs/client-library">クライアントライブラリ</a></p>

</section>

<LandingFacts />

<section class="nv-sec nv-band is-tint nv-limits" aria-labelledby="limits">

<p class="nv-eyebrow">制約</p>

<h2 id="limits" class="nv-h2">nvecd がしないこと</h2>

- **埋め込みは作りません。** nvecd はベクトルを保存して検索するだけです。アイテムのベクトル化は手元のモデルで行い、結果を `VECSET` で送ってください。
- **書き込めるのは 1 台だけです。** データは 1 つのプロセスのメモリにあります。[レプリカ](/ja/docs/replication)は全データの複製から読み取りに答えますが、書き込みはプライマリだけが受け付けます。シャーディングも、ノードをまたぐクエリもありません。
- **データはメモリに置きます。** ディスクから直接答えることはなく、メモリに収まらない規模のデータは対象外です。
- **モデルの推論はしません。** 順位は 2 つのスコア一覧を重みづけして合わせたもので、推論の結果ではありません。
- **まだ 1.0 前です。** 通信プロトコルと設定キーは、バージョン間で変わることがあります。

</section>

<LandingNext />

</div>
