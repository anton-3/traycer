# Durable JPEG snapshots in SpacetimeDB

The camera module stores one immutable JPEG per observation in `tray_snapshot`, independently of observation revisions. Python commits a local upload outbox before attempting the network; the dashboard reads photo bytes on demand directly from Maincloud.

Deployment verified **2026-10-04 08:01 UTC**: additive migration published to Maincloud `traycer-camera`, cached camera identity granted, vision restarted with the new uploader, and **24 existing JPEGs backfilled** (1,050,923 bytes). The outbox reports zero pending/quarantined/staging failures. Existing metadata counts are unchanged. [Runtime evidence](architecture/2026-10-04/jpeg-runtime-snapshot.json). Independent review has no remaining actionable correctness findings.

## Publish and provision

From the repository root, using the database owner's logged-in SpacetimeDB CLI:

```sh
./node_modules/.bin/tsc --noEmit -p vision/spacetimedb/tsconfig.json
spacetime publish traycer-camera --module-path vision/spacetimedb --server https://maincloud.spacetimedb.com --yes=remote,skip-login
vision/.venv/bin/python vision/scripts/stdb_snapshot_writer.py
python3 frontend/scripts/build.py
```

The migration adds four tables and three reducers and preserves existing rows. Never use `--delete-data` for this rollout. `set_snapshot_writer` is a scheduled reducer whose table is never populated: SpacetimeDB 2.x restricts manual calls to the owner/team. This permits safe provisioning after an additive upgrade without rerunning `init` or trusting the first public caller. The script grants the public identity in the cached camera token; it does not print/pass bearer tokens to the CLI. `--revoke` removes that grant.

Restart the vision service normally: `cd vision && uv run python -m traycer_vision.server`. Startup stages retained local JPEGs from the observation journal, including previous services and acknowledged metadata. Monitor `/health` → `spacetimedb.snapshots`: `pending`, `uploaded`, `quarantined`, `staging_failed`, `last_error`. Photos may arrive after metadata. If credentials change or metadata authentication recovery mints a new identity, grant the replacement before photo writes resume.

Every configured outbox base directory is automatically namespaced by a hash of URL/database, including explicit paths. Environment overrides cannot accidentally reuse another destination's acknowledgements. The configured Maincloud base is `vision/.runtime/snapshot_outbox/maincloud-traycer-camera`.

## Contracts and recovery

| Operation | Behavior |
|---|---|
| `upload_snapshot(observationId, sha256, jpeg)` | Granted writer; requires observation; validates JPEG markers/digest syntax and 256 KiB cap; identical retry is a no-op; differing replacement fails |
| Binary HTTP JSON | Hexadecimal JPEG string; no base64, disk path, or Buffer JSON wrapper |
| Staging | Copy crop into temporary directory; fsync JPEG/manifest; atomic rename; fsync parent |
| Acknowledgement | Commit `acked` manifest before spool JPEG cleanup; original crop remains for FastAPI/VLM |
| Timeout/lost ack/restart | Retry unchanged ID/digest/bytes; immutable server row deduplicates; durable ack suppresses re-upload |
| Missing observation/auth/config/network error | Retain JPEG and retry independently of metadata |
| Disk staging error | Retain retry intent and report backlog; worker retries without waiting for a new observation revision |
| Invalid JPEG/upload or HTTP 413 | Quarantine that photo; preserve error and original/spooled source for inspection |
| Startup backfill | Journal paths plus open-service cloud metadata; absent originals cannot be reconstructed |
| Dashboard | Visible/near-visible cards trigger per-ID SQL; validate hex/MIME/size; Blob/object URL; cache 16 photos; ten-second failure cooldown |
| Service change/navigation | Clear URLs; abort requests on navigation; ignore late completions |

Metadata updates never include JPEG bytes. Local `snapshot_path` and relative `snapshot_url` remain for FastAPI; the dashboard uses `observation_id` in the photo table. JPEGs are public like existing observations. New grants cover snapshot mutation; existing observation/service reducer and FastAPI access behavior remains unchanged.

The camera callback performs disk commits and never calls the network. Journal write failures retain an in-memory retry until disk recovery; a crash before a successful disk commit can still lose that metadata. Successful journal/outbox commits survive restart. A rename followed by a failed directory fsync is recovered by adopting the validated existing manifest on retry. SHA-256 is computed by the uploader and rechecked before every send; the module stores that client-provided digest and compares actual bytes on duplicate uploads.

## Retention

There is no automatic expiry. A granted writer may call `purge_service_snapshots(serviceId)` after closing a service. It preserves metadata/totals, deletes cloud photos, and writes a private `snapshot_purge` tombstone. Pending/offline uploads for that service are then rejected, so delayed retries cannot restore purged photos. Reopening the same service ID does not undo its purge; start a new service for new photo retention. Local originals and small ack manifests remain until a separate cleanup policy is selected.

## Verification

```sh
vision/.venv/bin/python vision/scripts/test_spacetime.py
vision/.venv/bin/python vision/scripts/test_snapshots.py
node frontend/tests/cloud-observations.cjs
node frontend/tests/dashboard-photos.cjs
for script in frontend/tests/*.cjs; do node "$script" || exit 1; done
./node_modules/.bin/tsc --noEmit -p vision/spacetimedb/tsconfig.json
```

`test_snapshot_module.py` tests an isolated server at `127.0.0.1:3101`, database `snapshot-test`; it deliberately never targets Maincloud. Publish the module there first. It checks owner-only grants, writer revocation, public buffer reads, missing observation retries, idempotency, conflicting replacement, size/type validation, independent metadata revisions, and retention including delayed uploads after purge.

Offline outbox tests cover restart/lost ack, original deletion while queued, checksum failure, auth hold, caps, staging/journal disk failure recovery, service stamps, metadata independence, and backfill of acknowledged metadata. Browser tests cover hex decoding, lazy visibility reads, loaded-image reuse, request deduplication, cache bounds, cooldown, validation, URL cleanup and aborted/late reads.

[Full architecture](spacetimedb-architecture-current.md) · [PNG](../output/imagegen/traycer-spacetimedb-architecture-current.png) · [editable SVG](../output/imagegen/traycer-spacetimedb-architecture-current.svg)

Live browser verification: all four visible dashboard photo cards loaded Blob URLs and decoded with nonzero image dimensions; no console errors. This check used an active dashboard tab and made no capture/review changes.
