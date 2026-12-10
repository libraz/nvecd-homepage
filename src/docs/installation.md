---
title: nvecd Installation - Packages, Docker Image and Source Build
description: Install nvecd from an RPM or DEB package, run the container image, or build from source with make or CMake, then start it under systemd and verify it.
---

# Installation

This page is for whoever installs and operates nvecd. It covers installing from a package or a container image, building from source, running the server, and diagnosing a build or startup that fails. Pick a method from the table, then follow its section.

| Method | When to use | What you get |
|---|---|---|
| [Package](#install-from-a-package) | Enterprise Linux 9 or 10, or Ubuntu 22.04 or 24.04, on `x86_64` / `aarch64` (`amd64` / `arm64`) | `nvecd` and `nvecd-cli` in `/usr/bin`, the systemd unit, the example configuration, the `nvecd` user and its data directories |
| [Container image](#container-image) | Running under Docker | `ghcr.io/libraz/nvecd` for `linux/amd64` and `linux/arm64`, running as the user `nvecd` (uid 1000) |
| [Build from source](#building-with-make) | Linux or macOS hosts without a package, a custom build, or the client library, its headers and the CMake and pkg-config files | Binaries in `build/bin/` and the client library in `build/lib/`; `make install` puts them under `/usr/local` by default |

## Supported platforms

nvecd builds and runs on Linux and macOS, on x86_64 and on 64-bit ARM. The build assumes a POSIX system with `epoll` or `kqueue` available to the I/O reactor; there is no Windows build.

Continuous integration builds and tests on Ubuntu only. macOS is supported, and the build carries macOS-specific configuration. No automated job exercises it, though, so a macOS regression is found by whoever builds there.

## Install from a package

Each release page on [GitHub](https://github.com/libraz/nvecd/releases) carries RPM packages for Enterprise Linux 9 and 10 (`x86_64`, `aarch64`) and DEB packages for Ubuntu 22.04 and 24.04 (`amd64`, `arm64`), with a `SHA256SUMS` file for all of them.

| Distribution | File name |
|---|---|
| Enterprise Linux 9, 10 | `nvecd-<version>-1.el<N>.<arch>.rpm` |
| Ubuntu 22.04 (`jammy`), 24.04 (`noble`) | `nvecd_<version>-1.<codename>_<arch>.deb` |

Install the package for the host straight from the release. `dnf` installs from a URL and resolves the dependencies. `apt` installs only a local file, so the DEB is downloaded first:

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

To check a package against `SHA256SUMS` before installing it, download both from the same release and install the local file:

```bash
curl -fLO https://github.com/libraz/nvecd/releases/download/v0.9.1/SHA256SUMS
curl -fLO https://github.com/libraz/nvecd/releases/download/v0.9.1/nvecd-0.9.1-1.el9.x86_64.rpm
sha256sum --check --ignore-missing SHA256SUMS
sudo dnf install ./nvecd-0.9.1-1.el9.x86_64.rpm
```

For a DEB, run the same `sha256sum` line between the `curl` and the `apt install`.

The EL tabs install the RPM and the Ubuntu tabs the DEB. A package installs these files:

| Path | Contents |
|---|---|
| `/usr/bin/nvecd`, `/usr/bin/nvecd-cli` | The server and the CLI |
| `/usr/lib/systemd/system/nvecd.service` | The service unit, with `ExecStart` pointing at `/usr/bin/nvecd` |
| `/etc/nvecd/config.yaml.example` | The annotated example configuration |
| `/etc/nvecd/config-schema.json` | The schema the server validates configuration against |

The package also creates the user and group `nvecd` and these directories, all owned by `nvecd`:

| Directory | Mode |
|---|---|
| `/var/lib/nvecd` | `0750` |
| `/var/lib/nvecd/snapshots` | `0700` |
| `/var/lib/nvecd/wal` | `0700` |

The package ships only the server and the CLI. The client library, its headers and the CMake and pkg-config files are installed by building from source.

The package never creates `/etc/nvecd/config.yaml`, and never enables, starts or restarts the service. The unit starts the server with `-c /etc/nvecd/config.yaml`, and the server exits when that file is missing. Copy the example into place, edit the copy, then enable the service:

```bash
sudo cp /etc/nvecd/config.yaml.example /etc/nvecd/config.yaml
sudo systemctl enable --now nvecd
```

Upgrading and removing the package treat the files differently:

| Operation | Effect |
|---|---|
| Upgrade | Replaces `/etc/nvecd/config.yaml.example` and `/etc/nvecd/config-schema.json` with the new version's files. Leaves `/etc/nvecd/config.yaml` alone |
| Upgrade, when either of those two files was edited | The RPM keeps the edited copy as `.rpmsave`; the DEB asks which one to keep |
| Upgrade, while the service runs | The running service keeps running the old binary until it is restarted |
| Remove | Stops the service and deletes the binaries and the unit. Keeps the `nvecd` user and everything under `/var/lib/nvecd`, so snapshots and write-ahead log segments survive |
| Remove (DEB) | Also keeps the two files under `/etc/nvecd` until the package is purged |

::: warning Installed from source before?
A host that installed nvecd from source should run `make uninstall` first. Otherwise two copies of the binary sit in `/usr/local/bin` and `/usr/bin`, and whichever comes first on `PATH` runs.
:::

## Container image

The image is published as `ghcr.io/libraz/nvecd` for `linux/amd64` and `linux/arm64`. Each release is tagged `X.Y.Z` and `X.Y`, and `latest` follows the highest released version. There is no major-only tag while the version is 0.x. The image runs as the user `nvecd` (uid 1000) and starts the server with `/etc/nvecd/config.yaml`.

::: tip Deploying with Docker?
[Docker deployment](/docs/docker-deployment) covers running the image in a deployment.
:::

The image reads no environment variable for configuration; configuration is a file. The default file is the one the image ships, and it sets four keys:

| Key | Value | Why |
|---|---|---|
| `api.tcp.bind` | `0.0.0.0` | A published port reaches the server |
| `api.http.bind` | `0.0.0.0` | A published port reaches the HTTP API |
| `api.http.enabled` | `true` | The health check calls the HTTP API |
| `network.monitoring_allow_cidrs` | `127.0.0.1/32` | The health check connects from loopback |

`network.allow_cidrs` keeps its default of loopback only. A client outside the container is therefore refused until a configuration that sets `network.allow_cidrs` is mounted at `/etc/nvecd/config.yaml`. Save this as `config.yaml`, replacing the ranges with the networks your clients connect from:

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

Then run the container with that file and a named volume for the data:

```bash
docker run -d --name nvecd \
  -p 11017:11017 -p 8080:8080 \
  -v "$PWD/config.yaml:/etc/nvecd/config.yaml:ro" \
  -v nvecd-data:/var/lib/nvecd \
  ghcr.io/libraz/nvecd:0.9.1
```

The image exposes `11017` and `8080`. The replication port is not exposed by default.

| Topic | Behaviour in the container |
|---|---|
| Passwords | `-e NVECD_SECURITY_REQUIREPASS=<value>` and `-e NVECD_REPLICATION_PASSWORD=<value>` work as they do outside a container, because the server reads them itself |
| Data volume | A named volume mounted at `/var/lib/nvecd` inherits the owner the image sets. A bind mount must be owned by uid 1000 and not writable by group or others, or the server exits at startup |
| CLI | Run `docker exec -it nvecd nvecd-cli` |
| Arguments | Arguments after the image name go to the server, so `docker run ghcr.io/libraz/nvecd:0.9.1 --version` prints the server's version |

The image's health check probes the HTTP API on port `8080` from loopback. The container reports unhealthy when a replaced configuration does any of these:

- disables HTTP;
- changes the port;
- leaves loopback in neither `network.allow_cidrs` nor `network.monitoring_allow_cidrs`.

In those cases, pass `--health-cmd` with a probe that fits, or `--no-healthcheck`.

The probe's connection counts against `performance.max_connections` like any other connection. While the limit is reached, the probe is answered `503`, and the container reports unhealthy until a connection closes.

## Compiler and CMake requirements

- CMake 3.15 or later.
- A C++17 compiler: GCC 9 or later, or Clang 10 or later. The build sets flags that only GCC and Clang accept, and no other compiler is configured for.
- zlib development headers, found with `find_package(ZLIB REQUIRED)`.
- A pthreads implementation, found with `find_package(Threads REQUIRED)`.
- A Python 3 interpreter, required at configure time whenever tests are built. Tests are built by default, and configuration fails without the interpreter.
- Optionally `readline`. When it is found, `nvecd-cli` gets tab completion and history; when it is not, the CLI builds without them.

These versions are the compatibility floor for the whole project and are not restated on other pages.

## Bundled dependencies

Seven dependencies are fetched by CMake's `FetchContent` at configure time and built as part of the project. Nothing needs to be installed for them, but the first configure of a clean tree needs network access.

| Dependency | Used for |
|---|---|
| yaml-cpp | Parsing the YAML configuration file |
| GoogleTest | The test suite; fetched only when `BUILD_TESTS` is on |
| spdlog | Server logging |
| lz4 | Compressing cached query results |
| nlohmann/json | JSON request and response bodies on the HTTP API |
| cpp-httplib | The HTTP server |
| json-schema-validator | Validating the configuration against the embedded schema |

Each is pinned to an immutable tag or commit, so a clean build resolves to the same sources every time.

On macOS, Homebrew prefixes are added to `CMAKE_PREFIX_PATH` for `find_package` and `find_library` only. They are deliberately not added to the include path, so a Homebrew copy of one of these libraries cannot shadow the pinned one.

## System packages

### Debian and Ubuntu

```bash
sudo apt-get update
sudo apt-get install -y build-essential cmake git python3 zlib1g-dev
```

Optional, for the CLI's line editing and for the formatting and lint targets:

```bash
sudo apt-get install -y libreadline-dev clang-format clang-tidy
```

### macOS

Install the Xcode command line tools, then the build tools:

```bash
xcode-select --install
brew install cmake
```

Optional, for the same reasons as above:

```bash
brew install readline llvm
```

`clang-format` and `clang-tidy` ship inside the `llvm` formula rather than with the command line tools, and the formula is not linked into `PATH` by default.

## Building with make

The `Makefile` wraps CMake. It configures into `build/`, then builds with one job per detected core.

```bash
git clone https://github.com/libraz/nvecd.git
cd nvecd
make
```

The wrapper passes no build type, and a configure that is given none selects `Release`, so a plain `make` produces an optimised build. For a debug build, pass the build type through to the configure step:

```bash
make CMAKE_OPTIONS="-DCMAKE_BUILD_TYPE=Debug" configure
make
```

Once `build/` holds a CMake cache, later `make` invocations reuse it, so values chosen at configure time persist. The variables the `Makefile` reads reach CMake as follows:

| Variable | Reaches CMake | Example |
|---|---|---|
| `CMAKE_OPTIONS` | Read by the `configure` target only | `make CMAKE_OPTIONS="-DCMAKE_BUILD_TYPE=Debug" configure` |
| `BUILD_TESTS` | Only when set on the command line or in the environment | `make BUILD_TESTS=OFF configure` |
| `PREFIX` (the install prefix) | Only when set on the command line or in the environment | `make PREFIX=/opt/nvecd install` |

Changing any other option means re-running `configure`.

## Building with CMake directly

```bash
cmake -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --parallel
```

Binaries land in `build/bin/` and libraries in `build/lib/`, regardless of which of the two paths configured the tree.

## Build types

| Build type | Flags added |
|---|---|
| `Debug` | `-g -O0 -fno-omit-frame-pointer` |
| `Release` | `-O3 -DNDEBUG` |
| `RelWithDebInfo` | CMake's defaults for the type |
| (unset) | Treated as `Release` |

Every build also gets `-Wall -Wextra -Wpedantic` and an architecture flag chosen by `NVECD_PORTABLE_BUILD`, described below. nvecd's own targets additionally promote `-Wswitch` to an error. Adding an enumerator therefore breaks the build at every switch that decides something about it.

## CMake options

| Option | Default | Effect |
|---|---|---|
| `BUILD_TESTS` | `ON` | Builds the test executables, fetches GoogleTest and requires a Python 3 interpreter |
| `ENABLE_ASAN` | `OFF` | Adds `-fsanitize=address -fno-omit-frame-pointer` |
| `ENABLE_TSAN` | `OFF` | Adds `-fsanitize=thread` |
| `ENABLE_COVERAGE` | `OFF` | Adds `--coverage -O0 -g` and defines the `coverage` and `coverage-clean` targets |
| `NVECD_PORTABLE_BUILD` | off | Selects a baseline architecture instead of tuning for the build host |

`NVECD_PORTABLE_BUILD` decides the architecture flag:

| `NVECD_PORTABLE_BUILD` | Flag | Resulting binary |
|---|---|---|
| off | `-march=native` | Tuned for the machine doing the compiling; may fault with an illegal instruction on an older CPU |
| on, x86_64 | `-march=x86-64` | Runs anywhere in that architecture family |
| on, 64-bit ARM | `-march=armv8-a` | Runs anywhere in that architecture family |

Turn it on whenever the build host and the run host are not the same machine. Continuous integration builds with it on.

Unlike the four options above, `NVECD_PORTABLE_BUILD` is not declared with CMake's `option()` command. It has no cache entry and no help text, and it does not appear in `cmake -LH` output, so nothing advertises it. Set it explicitly:

```bash
cmake -B build -DCMAKE_BUILD_TYPE=Release -DNVECD_PORTABLE_BUILD=ON
```

Sanitizers are mutually exclusive: a build with both `ENABLE_ASAN` and `ENABLE_TSAN` on does not link.

The build takes the version from the first of these that applies:

1. The `NVECD_VERSION` environment variable, when it is set.
2. The tag reported by `git describe --tags --abbrev=0`, with any leading `v` removed.
3. A default recorded in `CMakeLists.txt`, when no tag is reachable.

That one value is the project version. It is compiled into the binary (`--version`, `INFO`, `GET /info`) and sets the client library version and the CMake package version.

## Artifacts

A completed build produces three things:

- `build/bin/nvecd`: the server.
- `build/bin/nvecd-cli`: an interactive and one-shot client for the TCP protocol.
- `build/lib/libnvecdclient.so` on Linux, `build/lib/libnvecdclient.dylib` on macOS: the shared client library, described in [Client Library](/docs/client-library).

## Installing

### To the default prefix

```bash
make
sudo make install
```

The default prefix is `/usr/local`. Installed files:

| Path | Contents |
|---|---|
| `bin/nvecd`, `bin/nvecd-cli` | The server and the CLI |
| `lib/libnvecdclient.*` | The shared client library |
| `include/nvecd/` | `nvecdclient.h`, `nvecdclient_c.h`, and `client/error.h`, `client/export.h`, `utils/expected.h` |
| `lib/cmake/nvecd/` | The CMake package, exporting the `nvecd::client` target |
| `lib/pkgconfig/nvecdclient.pc` | The pkg-config file for the client library |
| `etc/nvecd/config.yaml.example` | The annotated example configuration, installed as a sample |
| `etc/nvecd/config-schema.json` | The schema the server validates configuration against |
| `share/doc/nvecd/` | `README.md` and the `docs/` tree (`en`, `ja` and `images`), laid out so the relative links resolve |

The server does not search for a configuration file. Started with no path, it runs on the built-in defaults, which accept local clients only (`network.allow_cidrs` defaults to `127.0.0.1/32`).

Installation never creates or removes `/etc/nvecd/config.yaml`, so an edited configuration survives reinstalling and uninstalling. Copy the sample into place, edit the copy and start the server with `-c /etc/nvecd/config.yaml`:

```bash
sudo mkdir -p /etc/nvecd
sudo cp /usr/local/etc/nvecd/config.yaml.example /etc/nvecd/config.yaml
```

A CMake project consumes the installed client library with:

```cmake
find_package(nvecd 0.8 CONFIG REQUIRED)
target_link_libraries(my_app PRIVATE nvecd::client)
```

Loading the installed library takes one more step, which differs by platform:

| Platform | Step |
|---|---|
| Linux | Run `sudo ldconfig` after installing, so the dynamic linker finds `libnvecdclient.so` under `/usr/local/lib` |
| macOS | The library's install name is `@rpath`-relative. A program linked by hand (not through the CMake target) must add `-Wl,-rpath,/usr/local/lib` to its link command to load it |

[Client Library](/docs/client-library) shows the commands.

### To another prefix

```bash
make PREFIX=/opt/nvecd install
```

Or, driving CMake directly:

```bash
cmake -B build -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX=/opt/nvecd
cmake --build build --parallel
sudo cmake --install build
```

The `Makefile` passes `PREFIX` to the configure step as `CMAKE_INSTALL_PREFIX`, so setting it on the `install` line reconfigures the tree.

### Uninstalling

```bash
sudo make uninstall
```

which drives the CMake target directly:

```bash
sudo cmake --build build --target nvecd-uninstall
```

Removal reads `install_manifest.txt` from the build directory, so it removes exactly what that build installed. A build tree that has been cleaned cannot uninstall a previous installation.

## Verifying the installation

```bash
nvecd --version
nvecd --help
```

The first prints the binary's version followed by a one-line description; the second prints the accepted options.

Validate a configuration file without starting the server:

```bash
nvecd --config-test -c /etc/nvecd/config.yaml
```

The exit status is zero when the file parses and validates. On success it prints `Configuration file is valid`, a blank line and the full configuration as `CONFIG SHOW` prints it, with secrets shown as `***`. This is the fastest way to confirm that an edit took effect. A file that fails to load or validate exits with status 1.

## Running the server

The server takes the configuration file as `-c`/`--config`/`--config=<file>`, or as a bare positional argument:

```bash
nvecd -c /etc/nvecd/config.yaml
```

| Option | Meaning |
|---|---|
| `-c <file>`, `--config <file>`, `--config=<file>` | Path to the configuration file |
| `-t`, `--config-test` | Validate the file, print the configuration and exit |
| `--standby` | Start as a replica with no source (see [Replication](/docs/replication)) |
| `-h`, `--help` | Print usage and exit |
| `-v`, `--version` | Print version information and exit |

Started with no configuration file, the server runs on the compiled-in defaults. `network.allow_cidrs` defaults to `127.0.0.1/32` with or without a file. A server started by accident is therefore not reachable from the network. A server in a container, or a client on another host, reaches it only after `network.allow_cidrs` lists that client's range. See [Configuration](/docs/configuration) for the full set.

The server reports a failed start on stderr:

| Failure | Output | Exit status |
|---|---|---|
| Usage error: an unknown option, a missing path, a second configuration file | `nvecd: <reason> (see nvecd --help)` | 2 |
| Any failure while the server starts | `Error: <message>` | 1 |

Two settings may come from the environment, so that a secret need not sit in the configuration file:

| Variable | Overrides |
|---|---|
| `NVECD_SECURITY_REQUIREPASS` | `security.requirepass` |
| `NVECD_REPLICATION_PASSWORD` | `replication.password` |

An unset or empty variable leaves the file value in force. The startup log names the variable, never its value. Every other option is set in the configuration file.

`SIGINT` and `SIGTERM` request a graceful shutdown. There is no reload signal: a configuration change that is not one of the runtime-settable variables takes a restart.

### Authenticating the CLI

When `security.requirepass` is set, `nvecd-cli` needs the password. There are two ways to supply it. Both keep it out of the process argument list, where any user on the machine could read it.

```bash
chmod 600 /path/to/nvecd-password
nvecd-cli --password-file /path/to/nvecd-password INFO
```

The password file must be a regular file owned by the user running the CLI, with no group or other permissions. The CLI refuses it otherwise, and refuses to follow a symlink to it.

`--password-env` names the variable to read; it does not read a fixed variable name.

```bash
export NVECD_PASSWORD='replace-me'
nvecd-cli --password-env NVECD_PASSWORD INFO
```

The two are mutually exclusive. A password containing a carriage return or newline is rejected, since neither can survive the line-oriented protocol.

## Running under systemd

The server runs in the foreground and stops on `SIGTERM`, so a plain service unit is enough. The repository ships it as [`support/systemd/nvecd.service`](https://github.com/libraz/nvecd/blob/main/support/systemd/nvecd.service); copy it to `/etc/systemd/system/` and adjust the paths.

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

The packaged unit uses `/usr/bin/nvecd` in `ExecStart`.

`Restart=on-failure` brings a node that crashed or was OOM-killed back five seconds later, in the role its replication state file records. On the primary of a replica set, that is sooner than an operator can fence it before promoting a replica, and the two nodes then both take writes. On such a primary, turn the restart off with a drop-in and run `sudo systemctl daemon-reload`:

```text
# /etc/systemd/system/nvecd.service.d/no-restart.conf
[Service]
Restart=no
```

[Unplanned failover](/docs/replication#unplanned-failover) gives the rest of the procedure.

`ReadWritePaths` has to cover `snapshot.dir` and, when the write-ahead log is enabled, `wal.dir`. The server creates both at startup. Under `ProtectSystem=strict` with those paths missing, it cannot, and it exits with `Error: snapshot.dir <path>: Read-only file system` or the same for `wal.dir`.

To keep the passwords out of the configuration file, add `Environment=` lines, or point `EnvironmentFile=` at a file readable by root only, with `NVECD_SECURITY_REQUIREPASS` and `NVECD_REPLICATION_PASSWORD`.

Set `logging.file` to an empty string to keep logs on stdout, where the journal collects them, and `logging.json` to `true` for a machine-readable format.

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now nvecd
journalctl -u nvecd -f
```

## File permissions and a dedicated user

Run the server as an unprivileged account that owns only its data:

```bash
sudo useradd --system --shell /usr/sbin/nologin --home-dir /var/lib/nvecd nvecd
sudo mkdir -p /var/lib/nvecd/snapshots /var/lib/nvecd/wal
sudo chown -R nvecd:nvecd /var/lib/nvecd
sudo chmod 700 /var/lib/nvecd/snapshots /var/lib/nvecd/wal
```

The configuration file holds `security.requirepass` in cleartext, so it should be readable by the service account and nobody else:

```bash
sudo chown root:nvecd /etc/nvecd/config.yaml
sudo chmod 640 /etc/nvecd/config.yaml
```

The server writes snapshots and write-ahead log segments under its own account. A snapshot taken in `fork` mode is written by a forked child. Both directories must therefore stay writable for the account for the lifetime of the process, not only at startup.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| The first configure fails while fetching a dependency | `FetchContent` clones each pinned dependency at configure time. Behind a proxy or without outbound network access, the configure step fails before any compilation starts | Configure once on a machine with access, or make the Git remotes reachable |
| Configure fails looking for a Python interpreter | The test tree requires one, and tests are on by default | Install Python 3, or configure with `-DBUILD_TESTS=OFF` if the tests are not wanted |
| The binary dies with an illegal instruction on another machine | A build without `NVECD_PORTABLE_BUILD` is compiled with `-march=native` for the build host | Rebuild with `-DNVECD_PORTABLE_BUILD=ON` |
| `nvecd-cli` has no tab completion | `readline` was not found when the CLI was configured. The search result is cached, so a rebuild alone does not pick it up | Install `readline` and re-run the configure step |
| The server refuses to start with `<key> must be an IPv4 address` or `<key> must not be empty` | A bind key holds a host name such as `localhost`, an IPv6 address or an empty value | Write an IPv4 literal: `127.0.0.1` for loopback, `0.0.0.0` for every interface |
| The server exits reporting that it cannot bind | Another process holds the port. A TCP or replication listener that cannot bind stops startup | Check with `lsof -i :11017`, then either stop it or change `api.tcp.port` or `replication.listen.port` |
| The HTTP port or the Unix socket does not answer, while TCP does | The HTTP listener or the Unix socket could not bind. It is logged as `listener_start_failed` and the server keeps running on the listeners that started | Find that log line, free the port or the socket path or change `api.http.port`, and restart |
| The server starts but refuses every connection | `network.allow_cidrs` defaults to `127.0.0.1/32`, and an explicit empty list denies everything | List the network of a client on another host, or outside the container the server runs in, explicitly. `api.tcp.bind` and `api.http.bind` must be an address that client can reach |
| Snapshot or write-ahead log writes fail with a permission error | The directories named by `snapshot.dir` and `wal.dir` must be owned by the account the server runs as and not writable by group or others (see [Persistence](/docs/persistence)). The server creates a missing `snapshot.dir`, and `wal.dir` when the write-ahead log is enabled, with their parents and mode `0700`. Where it lacks permission it cannot create either, and startup stops with `Error: <key> <path>: Permission denied` | Make the directories owned by the server's account and not writable by group or others |

## Next steps

- [Getting started](/docs/getting-started) - one session from an empty server to a saved snapshot.
- [Configuration](/docs/configuration) - every configuration key.
- [Docker deployment](/docs/docker-deployment) - running the image in a deployment.
- [Persistence](/docs/persistence) - snapshots, the write-ahead log and the directories they use.
- [Client library](/docs/client-library) - linking the installed client library from C and C++.
- [Development](/docs/development) - the test tiers and the conventions for changing the source.
