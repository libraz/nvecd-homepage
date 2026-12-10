---
layout: home
title: nvecd - 共起とベクトル検索を 1 つにまとめたインメモリサーバー
titleTemplate: false
description: nvecd は、一緒に扱われたアイテムの共起とベクトルの近さの両方で順位を付け、1 回のクエリで統合できるインメモリサーバーです。レコメンドや関連アイテムの表示に使えます。

hero:
  name: "nvecd"
  text: "一緒に扱われたものと、内容が近いもの"
  tagline: 同じアイテムについて、アイテム同士を結びつけるイベントと、アイテムに与えたベクトルの 2 つを 1 つのインメモリサーバーで保持します。クエリにはどちらか一方でも、両方を 1 つの順位に統合しても答えます。
  actions:
    - theme: brand
      text: GitHub で見る
      link: https://github.com/libraz/nvecd
    - theme: alt
      text: はじめる
      link: /ja/docs/getting-started

features:
  - icon:
      src: /icons/share-2.svg
    title: イベントからの共起
    details: 一緒に扱われたものでアイテムを順位づけます。最初のイベントから機能し、埋め込みモデルも学習の工程も要りません。
  - icon:
      src: /icons/compass.svg
    title: ベクトル検索
    details: 保存済みのアイテムやクエリベクトルに近いアイテムを探します。ベクトルは任意で、あとから足せます。nvecd はベクトルを保存しますが、生成はしません。
  - icon:
      src: /icons/merge.svg
    title: 1 回のクエリでフュージョン
    details: 2 つの順位を固定の配分か、アイテムごとのデータ量に応じた配分で混ぜます。新しいアイテムは主にベクトルで、十分に観測されたアイテムは主に行動で順位づけられます。
  - icon:
      src: /icons/clock.svg
    title: 減衰と削除
    details: イベントには時刻が伴い、古い結びつきは薄れていきます。CTXDEL はコンテキストを忘れてその寄与を取り消し、ITEMDEL はアイテムをすべてのストアから消します。
  - icon:
      src: /icons/hard-drive.svg
    title: 永続化とレプリケーション
    details: スナップショットと先行書き込みログで再起動から復旧でき、読み取り用のレプリカはプライマリの全体の複製から応答します。
  - icon:
      src: /icons/plug.svg
    title: テキストプロトコル、HTTP、C/C++
    details: TCP のテキストプロトコル、HTTP の JSON API、C++ と C のクライアントライブラリ、nvecd-cli から使えます。
---

<BehaviorReplay />

## システム構成 {#how-it-fits}

nvecd はアプリケーションの隣で 1 つのプロセスとして動きます。アプリケーションは起きたこと（`EVENT`）と、手元にあればアイテムの内容を表すベクトル（`VECSET`）を書き込み、順位（`SIM`、`SIMV`、`REC`、`TOP`）を問い合わせます。応答はすべてメモリから返し、ローカルディスク上のスナップショットと先行書き込みログで再起動から復旧できます。

<DocDiagram name="deployment-topology" alt="アプリケーションが 1 つの nvecd プロセスにイベントとベクトルを書き込み、順位を読み取る。プロセスはローカルディスクに永続化し、先行書き込みログを読み取り用レプリカへ送ることができる。" />

## クイックスタート {#quick-start}

### インストール {.qs-step #install}

各[リリース](https://github.com/libraz/nvecd/releases)には、`x86_64` と `aarch64` 向けの RPM パッケージ（Enterprise Linux 9 と 10）と DEB パッケージ（Ubuntu 22.04 と 24.04）を添付しています。コンテナイメージは `linux/amd64` と `linux/arm64` 向けの `ghcr.io/libraz/nvecd` です。

::: code-group

```bash [パッケージ]
sudo dnf install ./nvecd-0.9.0-1.el9.x86_64.rpm     # DEB の場合: sudo apt install ./nvecd_0.9.0-1.noble_amd64.deb
sudo cp /etc/nvecd/config.yaml.example /etc/nvecd/config.yaml
sudo systemctl enable --now nvecd
```

```bash [Docker]
docker run -d -p 11017:11017 -v "$PWD/config.yaml:/etc/nvecd/config.yaml:ro" -v nvecd-data:/var/lib/nvecd ghcr.io/libraz/nvecd:0.9.0
```

```bash [ソース]
git clone https://github.com/libraz/nvecd.git
cd nvecd
make                 # build/bin/nvecd、build/bin/nvecd-cli、build/lib/libnvecdclient を生成
sudo make install    # 任意: /usr/local 以下にインストール
```

:::

::: warning 接続を許可するネットワーク
コンテナは `0.0.0.0` で待ち受けますが、`network.allow_cidrs` を設定した構成をマウントするまで、受け付けるのはループバックのクライアントだけです。詳しくは[インストール](/ja/docs/installation)を参照してください。
:::

### サーバーを起動する {.qs-step #start-the-server}

ソースからビルドした場合は、設定例のスナップショット保存先を書き込める場所に変えてから起動します。

```bash
sed 's|/var/lib/nvecd/snapshots|/tmp/nvecd-data|' examples/config.yaml > /tmp/nvecd.yaml
./build/bin/nvecd -c /tmp/nvecd.yaml         # 127.0.0.1:11017 で待ち受け
```

### イベントを記録して問い合わせる {.qs-step #record-events-then-ask}

一緒に扱われたものを記録します。ベクトルは使いません。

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

### ベクトルを足して統合する {.qs-step #add-vectors-and-blend}

同じアイテムにベクトルを与えると、内容による類似も使えるようになります。

```bash
./build/bin/nvecd-cli -p 11017 VECSET widget 0.10 0.20 0.30 0.40
./build/bin/nvecd-cli -p 11017 VECSET gasket 0.15 0.18 0.32 0.41

./build/bin/nvecd-cli -p 11017 SIM widget 10 mode=fusion
# (2 results)
# 1) gasket (score: 0.5972)
# 2) flange (score: 0.4000)
```

フュージョンのクエリで最初の答えの順位が入れ替わるのは、`gasket` がベクトルを得て、`flange` にはベクトルがないからです。[クイックスタート](/ja/docs/getting-started)ではもう少し長い操作を順にたどり、それぞれのスコアを説明しています。

## nvecd が扱わないもの {#what-it-is-not}

- **埋め込みは作りません。** nvecd はベクトルを保存して検索するだけです。アイテムのエンコードは手元のモデルで行い、その結果を `VECSET` で送ってください。
- **書き込めるノードは 1 台です。** データセットは 1 プロセスのメモリに載ります。[レプリカ](/ja/docs/replication)は全体の複製から読み取りに応答しますが、書き込みを受けるのはプライマリだけです。シャーディングとノードをまたぐ検索はありません。
- **メモリ常駐です。** ディスクから読みながら応答することはなく、メモリに載らない規模は対象外です。
- **モデルのサービングは行いません。** 順位づけは 2 つのスコア列の重み付き統合であって、推論ではありません。

nvecd は 1.0 到達前です。ワイヤプロトコルと設定キーはバージョン間で変わることがあります。
