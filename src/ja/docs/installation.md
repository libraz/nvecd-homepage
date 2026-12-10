---
title: nvecd インストール - パッケージ・Docker・ソースビルド
description: nvecd を RPM または DEB パッケージで導入する手順、コンテナイメージの実行、make と CMake によるソースビルド、systemd での起動と動作確認を説明します。
---

# インストール

このページは、nvecd を導入して運用する人のためのものです。パッケージやコンテナイメージからのインストール、ソースからのビルド、サーバーの起動、ビルドや起動に失敗したときの切り分け方を扱います。次の表で方法を選び、該当する節に進んでください。

| 方法 | 向いている場面 | 導入されるもの |
|---|---|---|
| [パッケージ](#パッケージからインストールする) | Enterprise Linux 9/10 または Ubuntu 22.04/24.04 の `x86_64` / `aarch64`（`amd64` / `arm64`） | `/usr/bin` の `nvecd` と `nvecd-cli`、systemd ユニット、設定例、`nvecd` ユーザーとそのデータ用ディレクトリ |
| [コンテナイメージ](#コンテナイメージ) | Docker での実行 | `linux/amd64` と `linux/arm64` 向けの `ghcr.io/libraz/nvecd`。ユーザー `nvecd`（uid 1000）で動きます |
| [ソースからビルド](#make-でビルドする) | パッケージのない Linux や macOS のホスト、独自ビルド、クライアントライブラリ・そのヘッダ・CMake と pkg-config のファイルが必要な場合 | `build/bin/` のバイナリと `build/lib/` のクライアントライブラリ。`make install` は既定で `/usr/local` 以下に置きます |

## 対応プラットフォーム

nvecd は Linux と macOS の x86_64 および 64 ビット ARM でビルドして動作します。I/O リアクタが `epoll` または `kqueue` を使うため、POSIX 系のシステムが前提です。Windows 向けのビルドはありません。

継続的インテグレーションがビルドとテストを行うのは Ubuntu だけです。macOS は対応プラットフォームで、ビルド設定にも macOS 固有の記述があります。ただし自動実行されるジョブはないため、macOS でのリグレッションはその環境でビルドした人が見つけることになります。

## パッケージからインストールする

[GitHub](https://github.com/libraz/nvecd/releases) の各リリースページには、Enterprise Linux 9 と 10 向けの RPM パッケージ（`x86_64`、`aarch64`）と、Ubuntu 22.04 と 24.04 向けの DEB パッケージ（`amd64`、`arm64`）、およびそのすべてを対象とする `SHA256SUMS` ファイルを置いています。

| ディストリビューション | ファイル名 |
|---|---|
| Enterprise Linux 9、10 | `nvecd-<version>-1.el<N>.<arch>.rpm` |
| Ubuntu 22.04（`jammy`）、24.04（`noble`） | `nvecd_<version>-1.<codename>_<arch>.deb` |

ホストに合うパッケージを、リリースから直接インストールします。`dnf` は URL を受け取ってインストールし、依存関係も解決します。`apt` はローカルのファイルしかインストールできないので、DEB は先にダウンロードします。

::: code-group

```bash [EL 9]
# x86_64
sudo dnf install https://github.com/libraz/nvecd/releases/download/v0.9.1/nvecd-0.9.1-1.el9.x86_64.rpm
# aarch64
sudo dnf install https://github.com/libraz/nvecd/releases/download/v0.9.1/nvecd-0.9.1-1.el9.aarch64.rpm
```

```bash [EL 10]
# x86_64
sudo dnf install https://github.com/libraz/nvecd/releases/download/v0.9.1/nvecd-0.9.1-1.el10.x86_64.rpm
# aarch64
sudo dnf install https://github.com/libraz/nvecd/releases/download/v0.9.1/nvecd-0.9.1-1.el10.aarch64.rpm
```

```bash [Ubuntu 22.04]
# amd64
curl -fLO https://github.com/libraz/nvecd/releases/download/v0.9.1/nvecd_0.9.1-1.jammy_amd64.deb
sudo apt install ./nvecd_0.9.1-1.jammy_amd64.deb
# arm64
curl -fLO https://github.com/libraz/nvecd/releases/download/v0.9.1/nvecd_0.9.1-1.jammy_arm64.deb
sudo apt install ./nvecd_0.9.1-1.jammy_arm64.deb
```

```bash [Ubuntu 24.04]
# amd64
curl -fLO https://github.com/libraz/nvecd/releases/download/v0.9.1/nvecd_0.9.1-1.noble_amd64.deb
sudo apt install ./nvecd_0.9.1-1.noble_amd64.deb
# arm64
curl -fLO https://github.com/libraz/nvecd/releases/download/v0.9.1/nvecd_0.9.1-1.noble_arm64.deb
sudo apt install ./nvecd_0.9.1-1.noble_arm64.deb
```

:::

インストールする前にパッケージを `SHA256SUMS` と照合するには、同じリリースから両方をダウンロードし、ローカルのファイルをインストールします。

```bash
curl -fLO https://github.com/libraz/nvecd/releases/download/v0.9.1/SHA256SUMS
curl -fLO https://github.com/libraz/nvecd/releases/download/v0.9.1/nvecd-0.9.1-1.el9.x86_64.rpm
sha256sum --check --ignore-missing SHA256SUMS
sudo dnf install ./nvecd-0.9.1-1.el9.x86_64.rpm
```

DEB の場合は、`curl` と `apt install` のあいだで同じ `sha256sum` の行を実行します。

EL のタブは RPM を、Ubuntu のタブは DEB をインストールします。パッケージは次のファイルをインストールします。

| パス | 内容 |
|---|---|
| `/usr/bin/nvecd`、`/usr/bin/nvecd-cli` | サーバーと CLI |
| `/usr/lib/systemd/system/nvecd.service` | サービスユニット。`ExecStart` は `/usr/bin/nvecd` を指します |
| `/etc/nvecd/config.yaml.example` | 注釈付きの設定例 |
| `/etc/nvecd/config-schema.json` | サーバーが設定を検証するスキーマ |

パッケージはさらに、ユーザーとグループ `nvecd` と次のディレクトリを作成し、すべて `nvecd` の所有にします。

| ディレクトリ | モード |
|---|---|
| `/var/lib/nvecd` | `0750` |
| `/var/lib/nvecd/snapshots` | `0700` |
| `/var/lib/nvecd/wal` | `0700` |

パッケージに入っているのはサーバーと CLI だけです。クライアントライブラリ、そのヘッダ、CMake と pkg-config のファイルが必要な場合は、ソースからビルドしてインストールします。

パッケージが `/etc/nvecd/config.yaml` を作成することはありません。サービスを有効化、起動、再起動することもありません。ユニットは `-c /etc/nvecd/config.yaml` を付けてサーバーを起動し、このファイルがないとサーバーは終了します。設定例を所定の場所にコピーし、コピーの方を編集してから、サービスを有効にします。

```bash
sudo cp /etc/nvecd/config.yaml.example /etc/nvecd/config.yaml
sudo systemctl enable --now nvecd
```

アップグレードと削除では、ファイルの扱いが次のように変わります。

| 操作 | 結果 |
|---|---|
| アップグレード | `/etc/nvecd/config.yaml.example` と `/etc/nvecd/config-schema.json` が新しいバージョンのファイルに置き換わります。`/etc/nvecd/config.yaml` には触れません |
| アップグレード（この 2 つのどちらかを編集していた場合） | RPM は編集済みのファイルを `.rpmsave` として残します。DEB はどちらを残すかを尋ねます |
| アップグレード（サービスの動作中） | 動作中のサービスは、再起動するまで古いバイナリのまま動き続けます |
| 削除 | サービスが停止し、バイナリとユニットが消えます。`nvecd` ユーザーと `/var/lib/nvecd` 以下のすべては残るため、スナップショットと先行書き込みログのセグメントは失われません |
| 削除（DEB） | `/etc/nvecd` の 2 つのファイルも、パッケージを purge するまで残ります |

::: warning 以前にソースからインストールした場合
ソースから nvecd をインストールしたホストでは、先に `make uninstall` を実行してください。実行しないと `/usr/local/bin` と `/usr/bin` にバイナリが 2 つ並び、`PATH` で先に見つかる方が動きます。
:::

## コンテナイメージ

イメージは `linux/amd64` と `linux/arm64` 向けに `ghcr.io/libraz/nvecd` として公開しています。リリースごとに `X.Y.Z` と `X.Y` のタグを付け、`latest` は公開済みのうち最も高いバージョンを指します。バージョンが 0.x のあいだはメジャーだけのタグはありません。イメージはユーザー `nvecd`（uid 1000）で動き、`/etc/nvecd/config.yaml` を指定してサーバーを起動します。

::: tip Docker でデプロイする場合
イメージをデプロイで動かす手順は [Docker デプロイ](/ja/docs/docker-deployment) で扱います。
:::

イメージは設定のために環境変数を読みません。設定はファイルで行います。既定のファイルはイメージに同梱されたもので、設定しているキーは 4 つです。

| キー | 値 | 理由 |
|---|---|---|
| `api.tcp.bind` | `0.0.0.0` | 公開したポートからサーバーに届くようにします |
| `api.http.bind` | `0.0.0.0` | 公開したポートから HTTP API に届くようにします |
| `api.http.enabled` | `true` | ヘルスチェックが HTTP API を呼びます |
| `network.monitoring_allow_cidrs` | `127.0.0.1/32` | ヘルスチェックはループバックから接続します |

`network.allow_cidrs` は既定のループバックのみのままです。そのため、`network.allow_cidrs` を設定した構成を `/etc/nvecd/config.yaml` にマウントするまで、コンテナの外のクライアントは拒否されます。次の内容を `config.yaml` として保存し、範囲はクライアントが接続してくるネットワークに置き換えてください。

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

そのファイルと、データ用の名前付きボリュームを指定してコンテナを起動します。

```bash
docker run -d --name nvecd \
  -p 11017:11017 -p 8080:8080 \
  -v "$PWD/config.yaml:/etc/nvecd/config.yaml:ro" \
  -v nvecd-data:/var/lib/nvecd \
  ghcr.io/libraz/nvecd:0.9.1
```

イメージが公開するポートは `11017` と `8080` です。レプリケーション用のポートは既定では公開しません。

| 項目 | コンテナでの扱い |
|---|---|
| パスワード | `-e NVECD_SECURITY_REQUIREPASS=<value>` と `-e NVECD_REPLICATION_PASSWORD=<value>` は、サーバー自身が読むため、コンテナの外と同じように使えます |
| データボリューム | `/var/lib/nvecd` にマウントした名前付きボリュームは、イメージが設定した所有者を引き継ぎます。バインドマウントは uid 1000 の所有で、グループとその他に書き込み権限がない必要があります。満たさないとサーバーは起動時に終了します |
| CLI | `docker exec -it nvecd nvecd-cli` を実行します |
| 引数 | イメージ名の後ろの引数はサーバーに渡ります。たとえば `docker run ghcr.io/libraz/nvecd:0.9.1 --version` はサーバーのバージョンを表示します |

イメージのヘルスチェックは、ループバックからポート `8080` の HTTP API を確認します。差し替えた設定が次のいずれかに当たると、コンテナは unhealthy になります。

- HTTP を無効にしている
- ポートを変えている
- `network.allow_cidrs` と `network.monitoring_allow_cidrs` のどちらにもループバックがない

その場合は、`--health-cmd` に合う確認コマンドを渡すか、`--no-healthcheck` を指定してください。

確認の接続も、ほかの接続と同じく `performance.max_connections` に数えられます。上限に達しているあいだは確認に `503` が返り、接続が 1 本閉じるまでコンテナは unhealthy になります。

## コンパイラと CMake の要件

- CMake 3.15 以上。
- C++17 対応コンパイラ、すなわち GCC 9 以上または Clang 10 以上。ビルドは GCC と Clang だけが受け付けるフラグを設定するため、これ以外のコンパイラは想定していません。
- zlib の開発ヘッダ。`find_package(ZLIB REQUIRED)` で探索します。
- pthreads の実装。`find_package(Threads REQUIRED)` で探索します。
- Python 3 インタープリター。テストをビルドする場合は configure 時点で必須です。テストは既定でビルドされ、インタープリターが見つからないと configure が失敗します。
- 任意で `readline`。見つかると `nvecd-cli` にタブ補完と履歴が入り、見つからなければその機能なしでビルドされます。

ここに挙げたバージョンがプロジェクト全体の互換性の下限であり、ほかのページでは繰り返しません。

## 同梱される依存ライブラリ

7 つの依存ライブラリを CMake の `FetchContent` が configure 時に取得し、プロジェクトの一部としてビルドします。事前にインストールしておくものはありませんが、クリーンなツリーの最初の configure ではネットワーク接続が必要です。

| 依存ライブラリ | 用途 |
|---|---|
| yaml-cpp | YAML 設定ファイルの解析 |
| GoogleTest | テストスイート。`BUILD_TESTS` が有効なときだけ取得します |
| spdlog | サーバーのログ出力 |
| lz4 | キャッシュした検索結果の圧縮 |
| nlohmann/json | HTTP API の JSON リクエストと応答 |
| cpp-httplib | HTTP サーバー |
| json-schema-validator | 埋め込みスキーマによる設定の検証 |

いずれも変更されないタグまたはコミットに固定してあるため、クリーンビルドは常に同じソースに解決されます。

macOS では Homebrew のプレフィックスを `find_package` と `find_library` のためだけに `CMAKE_PREFIX_PATH` へ追加し、インクルードパスには意図的に加えません。そのため、Homebrew 側にこれらのライブラリが入っていても、固定したバージョンを覆い隠すことはありません。

## システムパッケージ

### Debian と Ubuntu

```bash
sudo apt-get update
sudo apt-get install -y build-essential cmake git python3 zlib1g-dev
```

CLI の行編集と、フォーマットおよび lint のターゲットを使う場合は次も入れます。

```bash
sudo apt-get install -y libreadline-dev clang-format clang-tidy
```

### macOS

Xcode コマンドラインツールを入れてから、ビルドツールを入れます。

```bash
xcode-select --install
brew install cmake
```

上と同じ用途で必要になるものは次のとおりです。

```bash
brew install readline llvm
```

`clang-format` と `clang-tidy` はコマンドラインツールではなく `llvm` の formula に含まれ、その formula は既定では `PATH` にリンクされません。

## make でビルドする

`Makefile` は CMake のラッパーです。`build/` へ configure したうえで、検出したコア数だけ並列にビルドします。

```bash
git clone https://github.com/libraz/nvecd.git
cd nvecd
make
```

このラッパーはビルドタイプを渡しません。ビルドタイプなしで configure すると `Release` が選ばれるので、素の `make` で最適化されたビルドができます。デバッグビルドにするには、configure の段階でビルドタイプを指定してください。

```bash
make CMAKE_OPTIONS="-DCMAKE_BUILD_TYPE=Debug" configure
make
```

`build/` に CMake のキャッシュができた後の `make` はそれを再利用するため、configure 時に選んだ値は保たれます。`Makefile` が読む変数は、次のように CMake へ渡ります。

| 変数 | CMake に渡る条件 | 例 |
|---|---|---|
| `CMAKE_OPTIONS` | `configure` ターゲットだけが読みます | `make CMAKE_OPTIONS="-DCMAKE_BUILD_TYPE=Debug" configure` |
| `BUILD_TESTS` | コマンドラインか環境変数で指定したときだけ | `make BUILD_TESTS=OFF configure` |
| `PREFIX`（インストール先プレフィックス） | コマンドラインか環境変数で指定したときだけ | `make PREFIX=/opt/nvecd install` |

それ以外のオプションを変えるには `configure` をやり直します。

## CMake を直接使ってビルドする

```bash
cmake -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --parallel
```

どちらの方法で configure した場合も、実行ファイルは `build/bin/`、ライブラリは `build/lib/` に出力されます。

## ビルドタイプ

| ビルドタイプ | 追加されるフラグ |
|---|---|
| `Debug` | `-g -O0 -fno-omit-frame-pointer` |
| `Release` | `-O3 -DNDEBUG` |
| `RelWithDebInfo` | そのタイプに対する CMake の既定値 |
| （未指定） | `Release` として扱います |

どのビルドにも `-Wall -Wextra -Wpedantic` と、後述する `NVECD_PORTABLE_BUILD` が決めるアーキテクチャフラグが付きます。さらに nvecd 自身のターゲットでは、`-Wswitch` をエラーに格上げしています。そのため列挙子を追加すると、その値について判断しているすべての switch でビルドが止まります。

## CMake オプション

| オプション | 既定値 | 効果 |
|---|---|---|
| `BUILD_TESTS` | `ON` | テスト実行ファイルをビルドし、GoogleTest を取得し、Python 3 インタープリターを必須にします |
| `ENABLE_ASAN` | `OFF` | `-fsanitize=address -fno-omit-frame-pointer` を追加します |
| `ENABLE_TSAN` | `OFF` | `-fsanitize=thread` を追加します |
| `ENABLE_COVERAGE` | `OFF` | `--coverage -O0 -g` を追加し、`coverage` と `coverage-clean` ターゲットを定義します |
| `NVECD_PORTABLE_BUILD` | 無効 | ビルドホストへの最適化ではなくベースラインのアーキテクチャを選びます |

`NVECD_PORTABLE_BUILD` はアーキテクチャフラグを決めます。

| `NVECD_PORTABLE_BUILD` | フラグ | できるバイナリ |
|---|---|---|
| 無効 | `-march=native` | コンパイルしたマシンに合わせて最適化されます。より古い CPU では不正命令で落ちる可能性があります |
| 有効、x86_64 | `-march=x86-64` | 同じアーキテクチャファミリーならどこでも動きます |
| 有効、64 ビット ARM | `-march=armv8-a` | 同じアーキテクチャファミリーならどこでも動きます |

ビルドホストと実行ホストが同じマシンでない場合は有効にしてください。継続的インテグレーションはこれを有効にしてビルドしています。

上の 4 つと違い、`NVECD_PORTABLE_BUILD` は CMake の `option()` で宣言されていません。キャッシュエントリもヘルプテキストもなく、`cmake -LH` の出力にも現れません。存在を知らせるものが何もないので、明示的に指定してください。

```bash
cmake -B build -DCMAKE_BUILD_TYPE=Release -DNVECD_PORTABLE_BUILD=ON
```

サニタイザーは排他です。`ENABLE_ASAN` と `ENABLE_TSAN` を両方有効にしたビルドはリンクできません。

ビルドは、次のうち最初に当てはまるものをバージョンにします。

1. 環境変数 `NVECD_VERSION`。設定されている場合に使います。
2. `git describe --tags --abbrev=0` が返すタグから、先頭の `v` を除いたもの。
3. `CMakeLists.txt` に記録された既定値。タグが見つからない場合に使います。

この 1 つの値がプロジェクトのバージョンです。バイナリ（`--version`、`INFO`、`GET /info`）に埋め込まれ、クライアントライブラリと CMake パッケージのバージョンにもなります。

## 生成される成果物

ビルドが完了すると 3 つのものができます。

- `build/bin/nvecd`: サーバー。
- `build/bin/nvecd-cli`: TCP プロトコル用の対話式および単発実行クライアント。
- Linux では `build/lib/libnvecdclient.so`、macOS では `build/lib/libnvecdclient.dylib`: 共有クライアントライブラリ。詳細は [クライアントライブラリ](/ja/docs/client-library) を参照してください。

## インストール

### 既定のプレフィックスへ

```bash
make
sudo make install
```

既定のプレフィックスは `/usr/local` です。インストールされるファイルは次のとおりです。

| パス | 内容 |
|---|---|
| `bin/nvecd`、`bin/nvecd-cli` | サーバーと CLI |
| `lib/libnvecdclient.*` | 共有クライアントライブラリ |
| `include/nvecd/` | `nvecdclient.h`、`nvecdclient_c.h`、および `client/error.h`、`client/export.h`、`utils/expected.h` |
| `lib/cmake/nvecd/` | `nvecd::client` ターゲットをエクスポートする CMake パッケージ |
| `lib/pkgconfig/nvecdclient.pc` | クライアントライブラリの pkg-config ファイル |
| `etc/nvecd/config.yaml.example` | 注釈付きの設定例（サンプルとしてインストールされます） |
| `etc/nvecd/config-schema.json` | サーバーが設定を検証するスキーマ |
| `share/doc/nvecd/` | `README.md` と `docs/` ツリー（`en`、`ja`、`images`）。相対リンクが解決できる配置です |

サーバーは設定ファイルを探しません。パスを指定せずに起動すると、組み込みの既定値で動き、ローカルのクライアントだけを受け付けます（`network.allow_cidrs` の既定値は `127.0.0.1/32` です）。

インストールが `/etc/nvecd/config.yaml` を作成・削除することはないため、編集した設定は再インストールやアンインストールの後も残ります。サンプルを所定の場所にコピーし、コピーの方を編集して、`-c /etc/nvecd/config.yaml` を付けてサーバーを起動してください。

```bash
sudo mkdir -p /etc/nvecd
sudo cp /usr/local/etc/nvecd/config.yaml.example /etc/nvecd/config.yaml
```

CMake プロジェクトからは次のようにインストール済みのクライアントライブラリを使います。

```cmake
find_package(nvecd 0.8 CONFIG REQUIRED)
target_link_libraries(my_app PRIVATE nvecd::client)
```

インストールしたライブラリをロードするには、プラットフォームごとにもう 1 つ手順が要ります。

| プラットフォーム | 手順 |
|---|---|
| Linux | インストール後に `sudo ldconfig` を実行し、動的リンカーが `/usr/local/lib` の `libnvecdclient.so` を見つけられるようにします |
| macOS | ライブラリのインストール名は `@rpath` 相対です。CMake ターゲットを使わず手動でリンクするプログラムは、リンクコマンドに `-Wl,-rpath,/usr/local/lib` を加えないとロードできません |

コマンド例は [クライアントライブラリ](/ja/docs/client-library) を参照してください。

### 別のプレフィックスへ

```bash
make PREFIX=/opt/nvecd install
```

CMake を直接使う場合は次のようにします。

```bash
cmake -B build -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX=/opt/nvecd
cmake --build build --parallel
sudo cmake --install build
```

`Makefile` は `PREFIX` を configure の段階で `CMAKE_INSTALL_PREFIX` として渡すため、`install` の行で指定するとツリーが再 configure されます。

### アンインストール

```bash
sudo make uninstall
```

これは CMake のターゲットを直接呼ぶのと同じです。

```bash
sudo cmake --build build --target nvecd-uninstall
```

削除はビルドディレクトリの `install_manifest.txt` を読むため、そのビルドがインストールしたものだけを正確に取り除きます。クリーンしてしまったビルドツリーからは、以前のインストールをアンインストールできません。

## インストールの確認

```bash
nvecd --version
nvecd --help
```

前者はバイナリのバージョンと 1 行の説明を、後者は受け付けるオプションを表示します。

サーバーを起動せずに設定ファイルを検証するには次のようにします。

```bash
nvecd --config-test -c /etc/nvecd/config.yaml
```

ファイルが解析および検証を通れば終了ステータスは 0 です。成功時には `Configuration file is valid`、空行、`CONFIG SHOW` と同じ形式の設定全体が表示されます。秘密の値は `***` で表示されます。編集が反映されたかを確認するには、これが最短の方法です。読み込みや検証に失敗したファイルは終了ステータス 1 で終了します。

## サーバーの起動

サーバーは設定ファイルを `-c`／`--config`／`--config=<file>` で受け取るほか、位置引数としても受け取ります。

```bash
nvecd -c /etc/nvecd/config.yaml
```

| オプション | 意味 |
|---|---|
| `-c <file>`、`--config <file>`、`--config=<file>` | 設定ファイルのパス |
| `-t`、`--config-test` | ファイルを検証し、設定を表示して終了します |
| `--standby` | 接続先のないレプリカとして起動します（[レプリケーション](/ja/docs/replication) を参照） |
| `-h`、`--help` | 使い方を表示して終了します |
| `-v`、`--version` | バージョン情報を表示して終了します |

設定ファイルなしで起動した場合は、コンパイル時の既定値で動作します。`network.allow_cidrs` の既定値は、ファイルの有無によらず `127.0.0.1/32` です。そのため、誤って起動したサーバーがネットワークから到達可能になることはありません。コンテナ内のサーバーや別ホストのクライアントが接続できるのは、`network.allow_cidrs` にそのクライアントの範囲を載せた後です。設定項目の一覧は [設定](/ja/docs/configuration) を参照してください。

起動に失敗すると、サーバーは stderr に次のように出力します。

| 失敗 | 出力 | 終了ステータス |
|---|---|---|
| 使い方の誤り（未知のオプション、パスの欠落、2 つ目の設定ファイル） | `nvecd: <reason> (see nvecd --help)` | 2 |
| サーバーの起動中に起きた失敗 | `Error: <message>` | 1 |

2 つの設定は環境変数から与えられるため、秘密の値を設定ファイルに置かずに済みます。

| 変数 | 上書きする設定 |
|---|---|
| `NVECD_SECURITY_REQUIREPASS` | `security.requirepass` |
| `NVECD_REPLICATION_PASSWORD` | `replication.password` |

変数が未設定または空のときは、ファイルの値が使われます。起動ログに出力されるのは変数の名前だけで、値は出力されません。それ以外のオプションはすべて設定ファイルで指定します。

`SIGINT` と `SIGTERM` は正常終了を要求します。設定を再読み込みするシグナルはありません。実行時に変更できる変数以外の設定変更には再起動が必要です。

### CLI の認証

`security.requirepass` を設定している場合、`nvecd-cli` にはパスワードが必要です。渡し方は 2 通りあり、どちらもパスワードをプロセスの引数リストに載せません。引数リストは同じマシンのどのユーザーからも読めるためです。

```bash
chmod 600 /path/to/nvecd-password
nvecd-cli --password-file /path/to/nvecd-password INFO
```

パスワードファイルは CLI を実行するユーザーが所有する通常ファイルで、グループとその他の権限がないことが条件です。それ以外は CLI が拒否し、シンボリックリンクもたどりません。

`--password-env` は読み取る変数名を指定するものであり、固定の変数名を読むわけではありません。

```bash
export NVECD_PASSWORD='replace-me'
nvecd-cli --password-env NVECD_PASSWORD INFO
```

この 2 つは排他です。復帰改行や改行を含むパスワードは、行指向のプロトコルでは扱えないため拒否されます。

## systemd での運用

サーバーはフォアグラウンドで動作し `SIGTERM` で停止するため、単純なサービスユニットで足ります。リポジトリには [`support/systemd/nvecd.service`](https://github.com/libraz/nvecd/blob/main/support/systemd/nvecd.service) として同梱しています。`/etc/systemd/system/` にコピーし、パスを環境に合わせてください。

```text
[Unit]
Description=nvecd vector search engine
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=nvecd
Group=nvecd
ExecStart=/usr/local/bin/nvecd -c /etc/nvecd/config.yaml
Restart=on-failure
RestartSec=5

NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/nvecd

[Install]
WantedBy=multi-user.target
```

パッケージ版のユニットは `ExecStart` に `/usr/bin/nvecd` を使います。

`Restart=on-failure` は、クラッシュしたノードや OOM で強制終了されたノードを 5 秒後に起動し直します。そのときの役割は、レプリケーションの状態ファイルに記録されたものです。レプリカを持つプライマリでは、オペレーターがレプリカを昇格する前に元のプライマリを止めるより先に再起動が起き、2 つのノードが両方とも書き込みを受け付けます。そうしたプライマリでは、ドロップインで自動再起動を止め、`sudo systemctl daemon-reload` を実行してください。

```text
# /etc/systemd/system/nvecd.service.d/no-restart.conf
[Service]
Restart=no
```

残りの手順は[計画外のフェイルオーバー](/ja/docs/replication#計画外のフェイルオーバー)にあります。

`ReadWritePaths` には `snapshot.dir` と、先行書き込みログを有効にしている場合は `wal.dir` を含める必要があります。サーバーは起動時にどちらも作成します。ただし `ProtectSystem=strict` のもとでこれらのパスが欠けていると作成できず、`Error: snapshot.dir <path>: Read-only file system`（`wal.dir` でも同様）を出力して終了します。

パスワードを設定ファイルに置きたくない場合は、`NVECD_SECURITY_REQUIREPASS` と `NVECD_REPLICATION_PASSWORD` を `Environment=` の行で、または root だけが読める `EnvironmentFile=` のファイルで与えます。

ログをジャーナルに集めるには `logging.file` を空文字列にして標準出力に出し、機械可読な形式が必要なら `logging.json` を `true` にします。

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now nvecd
journalctl -u nvecd -f
```

## ファイル権限と専用ユーザー

自分のデータだけを所有する非特権アカウントでサーバーを動かします。

```bash
sudo useradd --system --shell /usr/sbin/nologin --home-dir /var/lib/nvecd nvecd
sudo mkdir -p /var/lib/nvecd/snapshots /var/lib/nvecd/wal
sudo chown -R nvecd:nvecd /var/lib/nvecd
sudo chmod 700 /var/lib/nvecd/snapshots /var/lib/nvecd/wal
```

設定ファイルは `security.requirepass` を平文で保持するため、サービスアカウントだけが読めるようにします。

```bash
sudo chown root:nvecd /etc/nvecd/config.yaml
sudo chmod 640 /etc/nvecd/config.yaml
```

サーバーはスナップショットと先行書き込みログのセグメントを、自身のアカウントで書き込みます。`fork` モードのスナップショットは、fork した子プロセスが書き込みます。したがって両方のディレクトリは、起動時だけでなくプロセスが動いている間ずっとそのアカウントから書き込み可能である必要があります。

## トラブルシューティング

| 症状 | 原因 | 対処 |
|---|---|---|
| 最初の configure が依存ライブラリの取得で失敗する | `FetchContent` は configure 時に、固定した依存ライブラリを clone します。プロキシ配下や外向きのネットワークがない環境では、コンパイルが始まる前に configure が失敗します | 接続できるマシンで一度 configure するか、Git のリモートに到達できるようにしてください |
| Python インタープリターが見つからず configure が失敗する | テストツリーが必須としており、テストは既定で有効です | Python 3 を入れるか、テストが不要なら `-DBUILD_TESTS=OFF` を指定して configure してください |
| 別のマシンでバイナリが不正命令で落ちる | `NVECD_PORTABLE_BUILD` なしのビルドは、ビルドホスト向けに `-march=native` でコンパイルされています | `-DNVECD_PORTABLE_BUILD=ON` で再ビルドしてください |
| `nvecd-cli` でタブ補完が効かない | CLI を configure した時点で `readline` が見つかっていません。探索結果はキャッシュされるため、再ビルドだけでは反映されません | `readline` をインストールしてから configure をやり直してください |
| サーバーが `<key> must be an IPv4 address` か `<key> must not be empty` を出して起動しない | バインドアドレスの設定に、`localhost` のようなホスト名、IPv6 アドレス、空の値のどれかが書かれています | IPv4 のアドレスを書いてください。ループバックなら `127.0.0.1`、すべてのインターフェースなら `0.0.0.0` です |
| サーバーが bind できずに終了する | 別のプロセスがポートを使っています。TCP とレプリケーションのリスナーは、bind できないと起動を止めます | `lsof -i :11017` で確認し、そのプロセスを止めるか、`api.tcp.port` か `replication.listen.port` を変更してください |
| TCP は応答するが、HTTP のポートか Unix ソケットが応答しない | HTTP のリスナーか Unix ソケットが bind できませんでした。これは `listener_start_failed` としてログに残り、サーバーは開けたリスナーで動き続けます | そのログ行を確かめ、ポートかソケットのパスを空けるか `api.http.port` を変更してから再起動してください |
| サーバーは起動するが、すべての接続を拒否する | `network.allow_cidrs` の既定値は `127.0.0.1/32` です。明示的な空のリストはすべてを拒否します | 別ホストのクライアントや、サーバーが動くコンテナの外のクライアントは、そのネットワークを明示的に列挙してください。`api.tcp.bind` と `api.http.bind` も、そのクライアントが到達できるアドレスにしてください |
| スナップショットや先行書き込みログの書き込みが権限エラーになる | `snapshot.dir` と `wal.dir` が指すディレクトリは、サーバーを動かすアカウントが所有し、グループやその他のユーザーから書き込めない状態である必要があります（[永続化](/ja/docs/persistence) を参照）。サーバーは存在しない `snapshot.dir`（先行書き込みログが有効なら `wal.dir` も）を、親ごとモード `0700` で作成します。権限のない場所にはどちらも作成できず、`Error: <key> <path>: Permission denied` を出力して起動を中止します | ディレクトリをサーバーのアカウントの所有にし、グループやその他のユーザーから書き込めないようにしてください |

## 次のステップ

- [クイックスタート](/ja/docs/getting-started) - 空のサーバーからスナップショットの保存までを 1 つのセッションで通します。
- [設定](/ja/docs/configuration) - すべての設定項目。
- [Docker デプロイ](/ja/docs/docker-deployment) - イメージをデプロイで動かす手順。
- [永続化](/ja/docs/persistence) - スナップショット、先行書き込みログ、使用するディレクトリ。
- [クライアントライブラリ](/ja/docs/client-library) - インストールしたクライアントライブラリを C と C++ からリンクする方法。
- [開発](/ja/docs/development) - テストの階層と、ソースを変更するときの決まりごと。
