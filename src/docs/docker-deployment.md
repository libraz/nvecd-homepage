---
title: nvecd Docker Deployment - Image, Configuration, Volumes
description: Run the published nvecd container image with a mounted configuration, a data volume, health checks, passwords from the environment, Compose and replication.
---

# Docker Deployment

This page is for deploying nvecd from its published container image. It covers running the image with your own configuration and a persistent volume, the health check, Compose, building the image yourself and running a primary and a replica in containers.

<DocDiagram name="deployment-topology" alt="The application, through nvecd-cli, libnvecdclient or any client of the TCP protocol or the HTTP API, reports interactions with EVENT, stores embeddings with VECSET and asks for neighbours with SIM, SIMV, REC and TOP, over TCP port 11017, or over HTTP port 8080 when the HTTP API is enabled. One nvecd process holds both signals: a co-occurrence index built from the event stream as it arrives, a vector index that is flat, HNSW or IVF over the stored embeddings, and a similarity engine that ranks by events, by vectors or by both fused and returns ranked items and scores. On local disk it keeps a snapshot holding both signals and an optional write-ahead log replayed on restart. Optionally, the WAL streams over port 11019 to replicas that serve reads, and every node holds the whole data set in memory." />

## The image

| Property | Value |
| --- | --- |
| Repository | `ghcr.io/libraz/nvecd` |
| Platforms | `linux/amd64`, `linux/arm64` |
| Tags | `X.Y.Z` and `X.Y` per release; `latest` follows the highest released version. There is no major-only tag while the version is 0.x |
| User | `nvecd`, uid and gid 1000 |
| Entrypoint | `/usr/local/bin/nvecd`, with the default arguments `-c /etc/nvecd/config.yaml` |
| Exposed ports | `11017` (TCP protocol), `8080` (HTTP API) |
| Volume | `/var/lib/nvecd`, holding `snapshots/` and `wal/` |
| Files in `/etc/nvecd` | `config.yaml` (the image's configuration), `config.yaml.example`, `config-schema.json` |

The image also contains `nvecd-cli`. The server takes its configuration from a file. The only environment variables it reads are the two password overrides in step 5.

::: tip Pin a version
Every 0.x minor release may break compatibility, so pin `X.Y.Z` or `X.Y` in a deployment rather than `latest`.
:::

## 1. Write a configuration {#write-a-configuration}

The image's own `config.yaml` sets four keys and leaves everything else at the server default:

| Key | Value | Why |
| --- | --- | --- |
| `api.tcp.bind` | `0.0.0.0` | A published port reaches the server |
| `api.http.bind` | `0.0.0.0` | A published port reaches the HTTP API |
| `api.http.enabled` | `true` | The health check calls the HTTP API |
| `network.monitoring_allow_cidrs` | `127.0.0.1/32` | The health check connects from loopback |

`network.allow_cidrs` keeps its default, loopback only. The image as shipped therefore refuses every client outside the container. Mount a configuration that lists your clients' networks. Save this as `config.yaml`, replacing the ranges:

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

Keep the four keys from the table in any configuration you mount, or adjust the health check as described in step 4. For the full annotated set, start from `config.yaml.example` in the image or from [`examples/config.yaml`](https://github.com/libraz/nvecd/blob/main/examples/config.yaml) in the repository. [Configuration](/docs/configuration) describes every key.

Validate the file with the image before deploying it:

```bash
docker run --rm -v "$PWD/config.yaml:/etc/nvecd/config.yaml:ro" \
  ghcr.io/libraz/nvecd:0.9.1 -t -c /etc/nvecd/config.yaml
```

Arguments after the image name go to the server, so this runs `nvecd -t`. It prints `Configuration file is valid` and the resolved configuration, then exits.

## 2. Run the container {#run-the-container}

```bash
docker run -d --name nvecd \
  -p 11017:11017 -p 8080:8080 \
  -v "$PWD/config.yaml:/etc/nvecd/config.yaml:ro" \
  -v nvecd-data:/var/lib/nvecd \
  ghcr.io/libraz/nvecd:0.9.1
```

Then check it from the host:

```bash
curl -fsS http://127.0.0.1:8080/health/ready
docker exec -it nvecd nvecd-cli INFO
```

`docker logs nvecd` shows the server log. `logging.file` is empty by default, so the server logs to stdout, one JSON object per line.

::: warning Allow the addresses your clients actually arrive from
Publishing a port does not admit a client. The server checks the source address it sees against `network.allow_cidrs`. A refused connection is counted in `connections_refused_acl` and answered `ERROR NOPERM Access denied by network.allow_cidrs` on TCP or `403` on HTTP. If a client you expected is refused, read the address in the refusal log line and add its range.
:::

## 3. Keep the data on a volume {#keep-the-data-on-a-volume}

`snapshot.dir` defaults to `/var/lib/nvecd/snapshots` and `wal.dir` to `/var/lib/nvecd/wal`. Both are inside the image's volume. Mount a named volume or a host directory at `/var/lib/nvecd` so snapshots and write-ahead log segments outlive the container.

| Mount | Owner and modes |
| --- | --- |
| Named volume | Inherits what the image sets: `nvecd:nvecd`, `0750` on `/var/lib/nvecd` and `0700` on the two subdirectories |
| Bind mount | Must be owned by uid 1000 and not writable by group or others, or the server exits at startup. Prepare it as below |

```bash
sudo mkdir -p /srv/nvecd/snapshots /srv/nvecd/wal
sudo chown -R 1000:1000 /srv/nvecd
sudo chmod 750 /srv/nvecd
sudo chmod 700 /srv/nvecd/snapshots /srv/nvecd/wal
```

The server keeps its data in memory. Without a snapshot or the write-ahead log, a new container starts empty. Set `snapshot.interval_sec` for periodic snapshots, and `wal.enabled: true` to recover the writes made after the last one. [Persistence](/docs/persistence) explains what each recovers.

## 4. Health check {#health-check}

The image defines a health check:

```text
HEALTHCHECK --interval=10s --timeout=3s --start-period=5m --retries=3 \
    CMD curl -fsS http://127.0.0.1:8080/health/live || exit 1
```

Startup recovery loads the snapshot, replays the WAL and rebuilds any ANN index before the HTTP listener opens, so no probe can pass until it ends. The five-minute start period covers that; the first passing probe ends it early. If recovery on your data takes longer, raise it with `--health-start-period`, and give an orchestrator's liveness probe the same allowance, or the container is restarted in the middle of recovery.

The check holds for the image's configuration. The container reports unhealthy if a mounted configuration does any of the following:

- disables HTTP;
- moves HTTP off port `8080`;
- leaves `127.0.0.1` in neither `network.allow_cidrs` nor `network.monitoring_allow_cidrs`.

In that case, pass a probe that fits with `--health-cmd`, or turn the check off with `--no-healthcheck`.

The probe's connection counts against `performance.max_connections` like any other. While that limit is reached, the probe is answered `503`, and the container reports unhealthy until a connection closes.

`/health/live` is not the right probe for every job:

| Probe | What it reports | Use it for |
| --- | --- | --- |
| `/health/live` | Only that the process runs | The container health check |
| `/health/ready` | `503` while a snapshot is loading | A load balancer or an orchestrator's readiness check |
| `/health/primary` | Whether this node takes writes | Routing writes in a replica set |

[Operations](/docs/operations#liveness-readiness-and-write-routing) describes the probes.

## 5. Set a password {#set-a-password}

`security.requirepass` restricts write and admin commands. Supply it through the environment so it stays out of the mounted file:

```bash
docker run -d --name nvecd \
  -p 11017:11017 -p 8080:8080 \
  -e NVECD_SECURITY_REQUIREPASS='replace-me' \
  -v "$PWD/config.yaml:/etc/nvecd/config.yaml:ro" \
  -v nvecd-data:/var/lib/nvecd \
  ghcr.io/libraz/nvecd:0.9.1
```

`NVECD_SECURITY_REQUIREPASS` and `NVECD_REPLICATION_PASSWORD` work as they do outside a container, because the server reads them itself. An unset or empty variable leaves the file value in force. The startup log names the variable, never its value.

Inside the container, the CLI takes the password from a variable you name:

```bash
docker exec -it -e NVECD_PASSWORD='replace-me' nvecd \
  nvecd-cli --password-env NVECD_PASSWORD DUMP STATUS
```

::: warning Plaintext on every port
The TCP protocol, the HTTP API and the replication stream carry no TLS. Publish the ports on a private network only, or put a TLS-terminating proxy in front of them.
:::

## Docker Compose

The repository ships no Compose file. This one runs the same container as step 2 and takes the password from a `.env` file beside it:

```yaml
services:
  nvecd:
    image: ghcr.io/libraz/nvecd:0.9.1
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

The image's health check applies to the Compose service as it is.

## Resources and shutdown

The working set lives in memory, so size the container for the data. [Performance](/docs/performance#memory-sizing) gives the sizing arithmetic.

Set `memory.limit_mb` below the container's memory limit. At `memory.limit_mb`, the server refuses growing writes with `ERROR NOMEMORY Memory limit reached; delete data or raise memory.limit_mb` (HTTP `507`). It does so before it reaches the container's limit, so it is not killed for exceeding it.

In `fork` mode, a snapshot copies every page written while it runs, and those copies count against the container's memory limit. Leave headroom for them between `memory.limit_mb` and the container's limit on a write-heavy server, or the child or the server can be OOM-killed during a snapshot. The snapshot scheduler, and decay maintenance when the WAL is off, always fork whatever `snapshot.mode` says. See [Persistence](/docs/persistence#snapshot-modes).

`docker stop` sends `SIGTERM`, which starts a graceful shutdown:

- Running requests finish within `performance.shutdown_timeout_ms` (default 5000).
- The write-ahead log is flushed.

Shutdown writes no snapshot. To keep the data of a container with the WAL disabled, take one before stopping it: run `DUMP SAVE`, then wait for `DUMP STATUS` to report `completed`.

## Build the image yourself

The repository's `Dockerfile` builds a portable release binary in an Ubuntu stage and copies it into a slim runtime stage:

```bash
git clone https://github.com/libraz/nvecd.git
cd nvecd
docker build --build-arg NVECD_VERSION=0.9.1 -t nvecd:0.9.1 .
```

| Build argument | Default | Effect |
| --- | --- | --- |
| `NVECD_VERSION` | None; required | The version. Required because `.git` is not in the build context |
| `BUILD_JOBS` | 4 | The compile parallelism |

`make docker-build` runs the same build tagged `nvecd:latest`. It takes the version from `NVECD_VERSION` or the newest Git tag.

The build runs `nvecd -t` against the image's configuration, so an image whose default configuration does not validate is never produced.

## Replication between containers

A primary and a replica each need the write-ahead log with vector bodies and a replication listener reachable from the other node. The replication port is `11019` by default and is not exposed by the image.

1. On both nodes, enable the WAL with vector bodies and bind the listener to all interfaces. On the primary:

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

2. On the second node, set `initial_role: replica`.
3. On both containers, publish the replication port and list the other node in `network.allow_cidrs`.
4. Pass the shared `NVECD_REPLICATION_PASSWORD` to both.
5. Point the replica at the primary with `REPLICATION FOLLOW <host> <port>`.

The role is recorded in `<wal.dir>/replication.state` on the data volume, so a recreated container keeps the role it had. [Replication](/docs/replication) covers setup, handover and failover.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| The container exits at once | Read `docker logs`. A configuration error is printed as `Error: <message>`; validate the file with `-t` as in step 1. A bind mount with the wrong owner or mode also stops startup |
| Every client is refused | `network.allow_cidrs` is still the loopback default, or does not list the address the client arrives from |
| The container is unhealthy but serves clients | The mounted configuration disabled HTTP, moved its port or dropped loopback from both allow lists; fix it or replace the probe with `--health-cmd` |
| Data is gone after recreating the container | No volume at `/var/lib/nvecd`, or no snapshot and no WAL; see step 3 |
| Writes fail with `NOMEMORY` | `memory.limit_mb` is reached; delete data, raise the limit with `SET memory.limit_mb`, or give the container more memory |

## See also

- [Installation](/docs/installation) - Packages, source builds and systemd
- [Configuration](/docs/configuration) - Every key, its default and its range
- [Operations](/docs/operations) - Probes, monitoring, backups and shutdown
- [Persistence](/docs/persistence) - Snapshots and the write-ahead log
- [Replication](/docs/replication) - Primary and replica setup
