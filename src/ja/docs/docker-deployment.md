---
title: nvecd の Docker デプロイ - イメージ・設定・ボリューム
description: 公開されている nvecd のコンテナイメージを、設定ファイルのマウント、データ用ボリューム、ヘルスチェック、環境変数で渡すパスワード、Docker Compose、レプリケーションとあわせて動かす手順です。
---

# Docker デプロイ

公開されているコンテナイメージから nvecd をデプロイするためのページです。独自の設定と永続ボリュームでイメージを動かす手順、ヘルスチェック、Docker Compose、イメージの自前ビルド、コンテナでのプライマリとレプリカの構成を説明します。

<DocDiagram name="deployment-topology" alt="アプリケーションは、nvecd-cli、libnvecdclient、または TCP プロトコルか HTTP API の任意のクライアントを通じて、TCP のポート 11017 か、HTTP API を有効にしている場合は HTTP のポート 8080 に接続します。EVENT で行動を報告し、VECSET で埋め込みを保存し、SIM、SIMV、REC、TOP で近いアイテムを問い合わせます。1 つの nvecd プロセスが両方のシグナルを保持します。イベントの到着と同時に更新される共起インデックス、保存した埋め込みを flat・HNSW・IVF のいずれかで引く近似インデックス、イベント・ベクトル・両者の統合のどれかで順位を付けてアイテムとスコアを返す類似度エンジンです。ローカルディスクには、両方のシグナルを 1 ファイルに収めたスナップショットと、再起動時に再生する任意の先行書き込みログを置きます。任意で、WAL をポート 11019 から読み取りに応答するレプリカへ流せます。どのノードも全データをメモリに保持します。" />

## イメージ

| 項目 | 値 |
| --- | --- |
| リポジトリ | `ghcr.io/libraz/nvecd` |
| プラットフォーム | `linux/amd64`、`linux/arm64` |
| タグ | リリースごとに `X.Y.Z` と `X.Y`。`latest` は最も新しいリリースを指します。バージョンが 0.x の間は、メジャーバージョンだけのタグはありません |
| ユーザー | `nvecd`（uid、gid ともに 1000） |
| エントリーポイント | `/usr/local/bin/nvecd`。デフォルトの引数は `-c /etc/nvecd/config.yaml` |
| 公開ポート | `11017`（TCP プロトコル）、`8080`（HTTP API） |
| ボリューム | `/var/lib/nvecd`。`snapshots/` と `wal/` を含みます |
| `/etc/nvecd` のファイル | `config.yaml`（イメージの設定）、`config.yaml.example`、`config-schema.json` |

イメージには `nvecd-cli` も入っています。サーバーは設定をファイルから読みます。環境変数から読むのは、手順 5 で説明するパスワードの上書き 2 つだけです。

::: tip バージョンを固定する
0.x の間はマイナーリリースごとに互換性が変わることがあるため、デプロイでは `latest` ではなく `X.Y.Z` か `X.Y` を指定してください。
:::

## 1. 設定ファイルを書く {#write-a-configuration}

イメージに入っている `config.yaml` は 4 つのキーだけを設定し、それ以外はサーバーのデフォルト値のままです。

| キー | 値 | 理由 |
| --- | --- | --- |
| `api.tcp.bind` | `0.0.0.0` | 公開したポートからサーバーに届くようにするため |
| `api.http.bind` | `0.0.0.0` | 公開したポートから HTTP API に届くようにするため |
| `api.http.enabled` | `true` | ヘルスチェックが HTTP API を呼び出すため |
| `network.monitoring_allow_cidrs` | `127.0.0.1/32` | ヘルスチェックがループバックから接続するため |

`network.allow_cidrs` は、デフォルトのループバックのみのままです。そのため、同梱の設定ではコンテナの外にあるクライアントはすべて拒否されます。クライアントのネットワークを列挙した設定をマウントしてください。次の内容を `config.yaml` として保存し、アドレス範囲を書き換えます。

```yaml
api:
  tcp:
    bind: "0.0.0.0"
  http:
    enabled: true
    bind: "0.0.0.0"
network:
  allow_cidrs:
    - "10.0.0.0/8"
    - "172.16.0.0/12"
    - "192.168.0.0/16"
  monitoring_allow_cidrs:
    - "127.0.0.1/32"
```

マウントする設定には上の表の 4 つのキーを残すか、手順 4 のとおりにヘルスチェックを調整してください。注釈つきの全項目は、イメージ内の `config.yaml.example` か、リポジトリの [`examples/config.yaml`](https://github.com/libraz/nvecd/blob/main/examples/config.yaml) にあります。各キーの説明は[設定](/ja/docs/configuration)を参照してください。

デプロイの前に、イメージを使って設定ファイルを検証します。

```bash
docker run --rm -v "$PWD/config.yaml:/etc/nvecd/config.yaml:ro" \
  ghcr.io/libraz/nvecd:0.9.0 -t -c /etc/nvecd/config.yaml
```

イメージ名のあとに書いた引数はサーバーに渡されるため、このコマンドは `nvecd -t` を実行します。`Configuration file is valid` と解決済みの設定を出力して終了します。

## 2. コンテナを起動する {#run-the-container}

```bash
docker run -d --name nvecd \
  -p 11017:11017 -p 8080:8080 \
  -v "$PWD/config.yaml:/etc/nvecd/config.yaml:ro" \
  -v nvecd-data:/var/lib/nvecd \
  ghcr.io/libraz/nvecd:0.9.0
```

ホストから動作を確認します。

```bash
curl -fsS http://127.0.0.1:8080/health/ready
docker exec -it nvecd nvecd-cli INFO
```

サーバーのログは `docker logs nvecd` で確認できます。`logging.file` はデフォルトで空なので、サーバーは標準出力に 1 行 1 つの JSON オブジェクトとしてログを書きます。

::: warning クライアントが実際に接続してくるアドレスを許可する
ポートを公開しても、クライアントが許可されるわけではありません。サーバーは、自分から見える送信元アドレスを `network.allow_cidrs` と照合します。拒否された接続は `connections_refused_acl` に数えられ、TCP では `ERROR NOPERM Access denied by network.allow_cidrs`、HTTP では `403` が返ります。想定したクライアントが拒否される場合は、拒否のログ行に記録されたアドレスを確認し、その範囲を追加してください。
:::

## 3. データをボリュームに置く {#keep-the-data-on-a-volume}

`snapshot.dir` のデフォルトは `/var/lib/nvecd/snapshots`、`wal.dir` のデフォルトは `/var/lib/nvecd/wal` です。どちらもイメージのボリュームの中にあります。スナップショットと WAL のセグメントをコンテナより長く残すため、`/var/lib/nvecd` に名前つきボリュームかホストのディレクトリをマウントしてください。

| マウント | 所有者とモード |
| --- | --- |
| 名前つきボリューム | イメージの設定を引き継ぎます。所有者は `nvecd:nvecd` で、`/var/lib/nvecd` は `0750`、2 つのサブディレクトリは `0700` です |
| バインドマウント | uid 1000 が所有し、グループやその他のユーザーが書き込めない状態にする必要があります。そうでない場合、サーバーは起動時に終了します。次のように準備します |

```bash
sudo mkdir -p /srv/nvecd/snapshots /srv/nvecd/wal
sudo chown -R 1000:1000 /srv/nvecd
sudo chmod 750 /srv/nvecd
sudo chmod 700 /srv/nvecd/snapshots /srv/nvecd/wal
```

サーバーはデータをメモリに保持します。スナップショットも WAL もなければ、新しいコンテナは空の状態で起動します。定期的なスナップショットには `snapshot.interval_sec` を設定します。直近のスナップショット以降の書き込みも復旧するには、`wal.enabled: true` を設定します。それぞれで何が復旧されるかは[永続化](/ja/docs/persistence)で説明しています。

## 4. ヘルスチェック {#health-check}

イメージにはヘルスチェックが定義されています。

```text
HEALTHCHECK --interval=10s --timeout=3s --start-period=5m --retries=3 \
    CMD curl -fsS http://127.0.0.1:8080/health/live || exit 1
```

起動時の復旧では、HTTP のリスナーが開く前に、スナップショットの読み込み、WAL の再生、近似インデックス（ANN）の再構築を行います。そのため、復旧が終わるまでプローブは成功しません。5 分の猶予期間はこの時間のためのもので、最初にプローブが成功した時点で猶予期間は終わります。手元のデータで復旧にもっと時間がかかる場合は、`--health-start-period` で延ばしてください。オーケストレーターの liveness プローブにも同じ猶予を与えてください。そうしないと、復旧の途中でコンテナが再起動されます。

このヘルスチェックはイメージの設定を前提にしています。マウントした設定が次のどれかに当てはまると、コンテナは unhealthy になります。

- HTTP を無効にしている。
- HTTP のポートを `8080` 以外に変えている。
- `127.0.0.1` を `network.allow_cidrs` と `network.monitoring_allow_cidrs` のどちらにも入れていない。

その場合は、`--health-cmd` で構成に合ったプローブを指定するか、`--no-healthcheck` でヘルスチェックを無効にしてください。

プローブの接続も、ほかの接続と同じく `performance.max_connections` に数えられます。上限に達している間はプローブに `503` が返り、いずれかの接続が閉じるまでコンテナは unhealthy になります。

用途によって、使うべきプローブは異なります。

| プローブ | 示す内容 | 用途 |
| --- | --- | --- |
| `/health/live` | プロセスが動いていることだけ | コンテナのヘルスチェック |
| `/health/ready` | スナップショットの読み込み中は `503` | ロードバランサーやオーケストレーターの readiness チェック |
| `/health/primary` | このノードが書き込みを受け付けるかどうか | レプリカ構成での書き込み先の振り分け |

各プローブは[運用](/ja/docs/operations#死活、準備完了、書き込み先の判定)で説明しています。

## 5. パスワードを設定する {#set-a-password}

`security.requirepass` は、書き込みコマンドと管理コマンドを制限します。マウントするファイルに書かずに済むよう、環境変数で渡します。

```bash
docker run -d --name nvecd \
  -p 11017:11017 -p 8080:8080 \
  -e NVECD_SECURITY_REQUIREPASS='replace-me' \
  -v "$PWD/config.yaml:/etc/nvecd/config.yaml:ro" \
  -v nvecd-data:/var/lib/nvecd \
  ghcr.io/libraz/nvecd:0.9.0
```

`NVECD_SECURITY_REQUIREPASS` と `NVECD_REPLICATION_PASSWORD` は、サーバー自身が読むため、コンテナの外と同じように働きます。未設定か空の変数はファイルの値を変えません。起動ログには変数名だけが記録され、値は記録されません。

コンテナ内の CLI には、指定した環境変数からパスワードを渡します。

```bash
docker exec -it -e NVECD_PASSWORD='replace-me' nvecd \
  nvecd-cli --password-env NVECD_PASSWORD DUMP STATUS
```

::: warning どのポートも平文です
TCP プロトコル、HTTP API、レプリケーションストリームには TLS がありません。ポートはプライベートネットワークにだけ公開するか、TLS を終端するプロキシを前段に置いてください。
:::

## Docker Compose

リポジトリには Compose ファイルが含まれていません。次の例は手順 2 と同じコンテナを起動し、同じディレクトリの `.env` ファイルからパスワードを読みます。

```yaml
services:
  nvecd:
    image: ghcr.io/libraz/nvecd:0.9.0
    restart: unless-stopped
    ports:
      - "11017:11017"
      - "8080:8080"
    environment:
      NVECD_SECURITY_REQUIREPASS: ${NVECD_SECURITY_REQUIREPASS}
    volumes:
      - ./config.yaml:/etc/nvecd/config.yaml:ro
      - nvecd-data:/var/lib/nvecd

volumes:
  nvecd-data:
```

```bash
docker compose up -d
docker compose logs -f nvecd
docker compose exec nvecd nvecd-cli INFO
```

イメージのヘルスチェックは、Compose のサービスにもそのまま適用されます。

## リソースと停止

作業データはメモリに載るため、コンテナのメモリはデータ量に合わせて確保します。見積もりの計算は[パフォーマンス](/ja/docs/performance#メモリのサイジング)にあります。

`memory.limit_mb` は、コンテナのメモリ上限より低く設定してください。`memory.limit_mb` に達すると、サーバーはデータを増やす書き込みを `ERROR NOMEMORY Memory limit reached; delete data or raise memory.limit_mb`（HTTP では `507`）で拒否します。コンテナの上限より手前で拒否するため、上限超過で強制終了されることはありません。

`fork` モードのスナップショットは、実行中に書き込まれたページをすべてコピーし、そのコピーもコンテナのメモリ上限に数えられます。書き込みの多いサーバーでは、`memory.limit_mb` とコンテナの上限のあいだにその分の余裕を残してください。余裕がないと、スナップショットの途中で子プロセスかサーバーが OOM で強制終了されることがあります。スナップショットスケジューラと、WAL がオフのときの減衰メンテナンスは、`snapshot.mode` にかかわらず常に fork します。詳しくは[永続化](/ja/docs/persistence#スナップショットのモード)を参照してください。

`docker stop` は `SIGTERM` を送り、正常なシャットダウンを始めます。

- 実行中のリクエストは、`performance.shutdown_timeout_ms`（デフォルトは 5000）の範囲で処理を終えます。
- WAL がフラッシュされます。

シャットダウンはスナップショットを書きません。WAL を無効にしているコンテナのデータを残すには、停止の前にスナップショットを取ります。`DUMP SAVE` を実行し、`DUMP STATUS` が `completed` を返すまで待ってください。

## イメージを自分でビルドする

リポジトリの `Dockerfile` は、Ubuntu のステージでポータブルなリリースバイナリをビルドし、軽量な実行用ステージにコピーします。

```bash
git clone https://github.com/libraz/nvecd.git
cd nvecd
docker build --build-arg NVECD_VERSION=0.9.0 -t nvecd:0.9.0 .
```

| ビルド引数 | デフォルト | 効果 |
| --- | --- | --- |
| `NVECD_VERSION` | なし（必須） | バージョンです。ビルドコンテキストに `.git` が含まれないため、必ず指定します |
| `BUILD_JOBS` | 4 | コンパイルの並列数です |

`make docker-build` も同じビルドを行い、`nvecd:latest` のタグをつけます。バージョンは `NVECD_VERSION`、または最新の Git タグから取られます。

ビルドの途中でイメージの設定に対して `nvecd -t` を実行するため、デフォルトの設定が検証を通らないイメージは作られません。

## コンテナ間のレプリケーション

プライマリとレプリカには、それぞれベクトル本体を含む WAL と、相手のノードから到達できるレプリケーションリスナーが必要です。レプリケーションのポートはデフォルトで `11019` で、イメージでは公開されていません。

1. 両方のノードで、ベクトル本体を含む WAL を有効にし、リスナーをすべてのインターフェースにバインドします。プライマリの設定は次のとおりです。

```yaml
wal:
  enabled: true
  include_vectors: true
replication:
  initial_role: primary
  listen:
    enabled: true
    bind: "0.0.0.0"
    port: 11019
```

2. 2 台目のノードでは `initial_role: replica` を設定します。
3. 両方のコンテナでレプリケーションのポートを公開し、相手のノードを `network.allow_cidrs` に追加します。
4. 共通の `NVECD_REPLICATION_PASSWORD` を両方に渡します。
5. `REPLICATION FOLLOW <host> <port>` で、レプリカをプライマリに向けます。

ロールはデータボリューム上の `<wal.dir>/replication.state` に記録されます。そのため、コンテナを作り直しても元のロールが保たれます。構成、ハンドオーバー、フェイルオーバーは[レプリケーション](/ja/docs/replication)で説明しています。

## トラブルシューティング

| 症状 | 原因と対処 |
| --- | --- |
| コンテナがすぐに終了する | `docker logs` を確認します。設定エラーは `Error: <message>` と出力されるので、手順 1 のとおり `-t` で設定ファイルを検証します。バインドマウントの所有者やモードが誤っている場合も起動が止まります |
| すべてのクライアントが拒否される | `network.allow_cidrs` がデフォルトのループバックのままか、クライアントの送信元アドレスが含まれていません |
| unhealthy だがクライアントには応答している | マウントした設定で HTTP が無効になっているか、ポートが変わっているか、両方の許可リストからループバックが外れています。設定を直すか、`--health-cmd` でプローブを差し替えます |
| コンテナを作り直したらデータが消えた | `/var/lib/nvecd` にボリュームがないか、スナップショットも WAL もありません。手順 3 を参照してください |
| 書き込みが `NOMEMORY` で失敗する | `memory.limit_mb` に達しています。データを削除するか、`SET memory.limit_mb` で上限を上げるか、コンテナのメモリを増やします |

## 関連ページ

- [インストール](/ja/docs/installation) - パッケージ、ソースからのビルド、systemd
- [設定](/ja/docs/configuration) - すべてのキーとデフォルト値、範囲
- [運用](/ja/docs/operations) - プローブ、監視、バックアップ、停止
- [永続化](/ja/docs/persistence) - スナップショットと WAL
- [レプリケーション](/ja/docs/replication) - プライマリとレプリカの構成
