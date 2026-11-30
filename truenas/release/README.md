# TrueNAS release installation, upgrades and rollback

The standard-library Python tools support the validated DXP4800 GT on TrueNAS 25.10. They preserve native settings, advanced profile fields, credentials, TLS files, app configuration and existing startup-task enable flags. Other models/OS versions require compatibility validation before this installer accepts them. No repository checkout or language toolchain is needed on the NAS.

## Release status

**[Experimental Beta 1](https://github.com/Terror-Byter/ugreen-nas-control-truenas/releases/tag/v2026.11.30-beta.1) is available for testing.** It is unsigned and supports fresh installs only. The intended first-install path is the standalone terminal installer, not the TrueNAS Apps catalog or the upstream Unraid plugin.

The release-bundle entry point is [`install.sh`](install.sh). It verifies the bundle, previews the host changes, and asks the operator to choose the `Admin` password before activation. Read the command options with `sh truenas/release/install.sh --help` from this checkout. Install only from a complete, verified bundle, not from the script on its own. The terminal wrapper has been tested offline; its complete first-install flow has not yet been verified on physical hardware. Stock-white startup lights and the native reboot and rollback behavior were tested separately on the DXP4800 GT.

The remaining sections document advanced build, packaging, and recovery procedures for developers and operators. They are not a public download or a first-install quickstart.

## Advanced: build and transfer

Build the native binaries with `truenas/Tachometer.Dockerfile` and the web image with `truenas/Dockerfile`, both for Linux/amd64. Run the repository checks and HTTPS smoke tests before packaging. Give the web image an immutable release tag, then export it:

```sh
docker --context orbstack save IMAGE_TAG | gzip > image.tar.gz
python3 truenas/release/pack.py --native-dir NATIVE_BUILD_DIRECTORY \
  --version RELEASE_VERSION --image IMAGE_TAG --image-archive image.tar.gz \
  --output release.tar.gz
```

The packer prints the package SHA-256 and the image **configuration** ID. It derives the latter from the exported image: OrbStack's OCI index ID is not the NAS configuration ID. Alternatively, `--image-id` accepts an independently verified NAS configuration ID. Archives are reproducible for identical version, source, binaries and image metadata. They contain only the declared native/admin files; no settings, credentials or checkout metadata are included.

A first install with no existing NAS Control app, host tasks, or settings starts the GT’s stock-style LED Status mode: steady white power, white LAN and populated drive activity, and amber status warnings where supported. There is no decorative effect. The installer checks for a competing LED service before enabling this mode and requires a fresh readback of the steady white power light before reporting success. A reinstall or upgrade preserves a saved LED profile and its enable setting.

Transfer `release.tar.gz`, `image.tar.gz` and the reviewed `manager.py` to the NAS. Keep the printed package SHA-256 separately. These hashes detect tampering or corruption; they do not establish publisher identity. Signed-distribution tooling is documented below; no public signed bundle has been published. Load the image with `sudo docker load -i image.tar.gz` before planning; the manager checks the loaded image's exact ID and architecture. Retain the previous images and native release directories for rollback.

## Plan and apply on the NAS

```sh
sudo python3 -I -B manager.py plan release.tar.gz --sha256 PACKAGE_SHA256
sudo python3 -I -B manager.py apply release.tar.gz --sha256 PACKAGE_SHA256 --expected PLAN_TOKEN
sudo python3 -I -B manager.py status
```

`plan` is read-only. The token binds the package, resolved Compose configuration and current app/tasks/settings/TLS/service state. A changed token requires a new plan. `inspect release.tar.gz --sha256 PACKAGE_SHA256` validates an archive offline without contacting the NAS.

The default native root is `/mnt/services/ugreen-native`. A fresh install can use a different pool: pass the same `--native-root /mnt/POOL/PATH/native` to `prepare.py`, `manager.py`, `maintenance.py` and `lifecycle.py` whenever operating on it. Choose an absolute path below the pool (not the pool root), with an existing protected parent. Use only letters, numbers, dots, underscores and hyphens in path components; no symlinks, traversal or group/other-writable parents. A system can have only one active NAS Control host installation. Selecting another root does not migrate any existing app or native tasks; use the existing root for upgrades and recovery. The default app is `ugreen-nas-monitor`; `--app` selects another app name. Startup tasks are discovered by their four existing UGREEN comments, never by hardcoded numeric IDs. Ambiguous or incomplete legacy task sets are refused. Existing enabled flags and task metadata are retained; new tasks use enabled POSTINIT commands with digest checks.

Application is serialized against other releases and the settings API. Files are staged into a protected immutable directory, then a durable transaction record is written **before** services or startup tasks change. The old fan is stopped through its firmware-restore hook. New services, native telemetry, alert registration, exact container image, verified HTTPS and administrator authentication are checked before success. TLS/access settings and profile bytes are checked again. Saved files are not rewritten or downgraded.

Runtime activation preserves which optional services were active. The new bootstrap can start only that subset without briefly activating stopped services. Normal boot still follows saved enable flags. An older bootstrap cannot preserve an enabled-but-stopped service; such a rollback/upgrade plan is refused. Likewise an active service with a disabled saved opt-in must be reconciled before replacement. These refusals avoid silently changing user choices.

## Fresh installation

Prepare an SSD-backed configuration/log directory and valid `tls.crt`, `tls.key` and `users.htpasswd` files using the existing HTTPS setup instructions. Resolve `compose.yaml`, `compose.gt-tach.yaml` and `compose.control.yaml` to Compose **JSON**, with all environment variables expanded and existing `/config` and `/logs` directories. The administration bind must use `<native-root>/api` read-only at `/control`. Pass that JSON with `--compose compose.json` to both `plan` and `apply` when the selected app does not exist.

The installer creates missing native settings with fan control and MQTT disabled, creates the four startup tasks when absent, and creates the custom app through middleware. Only the LED service is enabled for the stock panel on a first install; fan control stays with firmware and MQTT and the power-button handler remain disabled. It does not invent TLS credentials or overwrite existing settings. Fresh-install rollback removes only the created app/startup tasks, stops its native services and removes the owned runtime alert mount; it retains settings, staged releases and supplied TLS/log files. LED registers can retain their last written appearance after the service stops; rollback does not promise to restore the previous physical colors. This is recovery, not data deletion.

## Rollback and interrupted operations

Every apply prints an absolute transaction JSON path under `<native-root>/deployments`. Records are root-only and contain the previous app and owned task definitions, exact running image identity and manager SHA-256. Keep them with the retained releases/images and the matching manager script. The current transaction format is schema 2; earlier prototype records require their original manager.

```sh
sudo python3 -I -B manager.py rollback-plan /mnt/services/ugreen-native/deployments/TRANSACTION.json
sudo python3 -I -B manager.py rollback /mnt/services/ugreen-native/deployments/TRANSACTION.json --expected ROLLBACK_TOKEN
```

A failed activation attempts recovery automatically and reports failure even when recovery succeeds. Explicit rollback also handles interrupted `applying`/`rolling-back` transactions. It restores the prior app and boot commands, reactivates the previous native release, and verifies its health. Current settings remain intact. Resolve pending or failed-recovery transactions before applying another release; `status` lists their phases. A disk-full error does not prevent an automatic runtime restoration attempt, although the journal may remain pending until space is available and explicit recovery is completed.

Do not delete old native directories, transaction records or Docker images before deciding rollback is no longer needed. Future semantic settings conversions, arbitrary app-layout migration and destructive data erasure are not implemented. Reference-aware staged-release cleanup and settings transfer are described below. Active hardware-control upgrade/restore should be validated with access to the physical hardware.

## Preparing a new HTTPS installation

Keep `prepare.py`, `maintenance.py` and `manager.py` together in a protected directory on the NAS. Load the verified image first. `prepare.py` creates a **new** data directory, a one-year self-signed certificate with the requested hostname/IP SAN, a bcrypt administrator password file, private permissions and resolved `compose.json`. The default username is `Admin`. It requires you to enter and confirm your own password privately; there is no preset password. For advanced use, `--user` overrides the username and `--password-stdin` reads the password from standard input without placing it in process arguments. Passwords must be 12–72 UTF-8 bytes to avoid bcrypt truncation. The tool prints the certificate fingerprint, never the password. Trust that certificate explicitly, or substitute a matching certificate/key from your own CA.

```sh
sudo python3 -I -B prepare.py --data /mnt/services/ugreen-data \
  --image IMAGE_TAG --image-id NAS_IMAGE_CONFIG_ID --host NAS_IP_OR_DNS
sudo python3 -I -B manager.py plan release.tar.gz --sha256 PACKAGE_SHA256 \
  --compose /mnt/services/ugreen-data/compose.json
sudo python3 -I -B manager.py apply release.tar.gz --sha256 PACKAGE_SHA256 \
  --compose /mnt/services/ugreen-data/compose.json --expected PLAN_TOKEN
```

Fresh installs managed by this preparer put credentials and browser sessions in a dedicated writable `/login` mount; the TLS certificate and private key stay in read-only `/config`. The sign-in page offers **Keep me signed in** (30 days). Without it, the cookie is limited to the browser session with a 12-hour server-side maximum. **Settings → Login** offers password changes, signing out this browser or all browsers, and independently enabling Guest View (off by default). Password changes invalidate all old sessions. Guest View never authorizes hardware or host administration. Use a dedicated HTTPS hostname where other services do not share the hostname or trust boundary. Old deployments without the managed mount retain their previous credentials and authorization; this installer does not automatically migrate them.

Preparation does not start the dashboard or a native service; it uses a short-lived container to generate the password file. It refuses to overwrite a directory. The default HTTPS port is 38443; `--port` changes it. The installer creates the four native startup tasks and the custom app, enables stock-style status LEDs only on a fresh install, and leaves fans under firmware control. For an existing installation, omit `--compose` to retain its complete current app configuration.

## Settings transfer, migration and recovery

`maintenance.py` exports an unversioned native/legacy settings directory into a versioned, digest-checked schema-1 transfer. It preserves file bytes, unknown fields, credentials, advanced settings, LED configuration, custom sensor scripts and executable bits. The lock file is excluded. Import does not rewrite upstream fan `cfg_version` 1 or 2: those formats are already supported. A future fan version is refused. Schema-0 flat base64 transfer envelopes can also be read; this is a transfer compatibility format, not an Unraid backup standard. There is no generic semantic converter for future settings versions.

```sh
sudo python3 -I -B maintenance.py settings-export /mnt/services/ugreen-native/settings \
  --output /mnt/services/ugreen-native/settings-transfer.json
sudo python3 -I -B maintenance.py settings-plan /mnt/services/ugreen-native/settings-transfer.json \
  --sha256 TRANSFER_SHA256 --destination /mnt/services/ugreen-native/settings-import-example
sudo python3 -I -B maintenance.py settings-import /mnt/services/ugreen-native/settings-transfer.json \
  --sha256 TRANSFER_SHA256 --destination /mnt/services/ugreen-native/settings-import-example \
  --expected IMPORT_PLAN_TOKEN
```

The transfer contains secrets: output is root-only, and imported files/directories are private. Treat other source directories as offline during export. Import creates a new directory atomically, refuses existing destinations, validates paths/digests/size limits and never executes scripts or starts services. Before activating imported Unraid settings, review device mappings and custom script paths; files retain their upstream meaning and opt-ins rather than silently losing features.

Activation and recovery require **all native services stopped**, including administration, status, collectors and the inventory timer. Stop the fan through its normal systemd stop hook to restore firmware ownership. Use the installed manager's `Host.stop()` from a root maintenance script, or stop the same units through systemd. These offline operations deliberately do not restart services or enable imported controls.

```sh
sudo python3 -I -B maintenance.py settings-activate-plan /mnt/services/ugreen-native/settings-import-example
sudo python3 -I -B maintenance.py settings-activate /mnt/services/ugreen-native/settings-import-example \
  --expected ACTIVATION_PLAN_TOKEN
sudo python3 -I -B maintenance.py settings-recover-plan SETTINGS_TRANSFER_JOURNAL
sudo python3 -I -B maintenance.py settings-recover SETTINGS_TRANSFER_JOURNAL --expected RECOVERY_PLAN_TOKEN
```

Activation keeps the complete previous settings directory and writes a durable journal before renaming anything. Recovery handles an interruption between directory renames as well as a completed activation. It refuses to overwrite settings edited since activation: export/reconcile those edits first. Resume the verified saved bootstrap only after reviewing opt-ins and completing recovery. Current active-control hardware migration still requires physical validation. Settings backups and transfer journals are never deleted by release cleanup.

## Retiring rollback points and reclaiming release space

Cleanup considers every app configuration, startup command, native systemd command/working directory and **every unretired transaction**. It retains those references plus the newest two staged releases by default (`--keep` must be at least 1). Only exact `release-<24 hex>` directories with their declared files are eligible. Unknown contents, symlinks, modified payloads and stale plans are refused. Legacy native/admin directories, packages, Docker images, manager tools, validation evidence, settings and TLS are outside its deletion scope.

```sh
sudo python3 -I -B maintenance.py retire-plan TRANSACTION_JSON
sudo python3 -I -B maintenance.py retire TRANSACTION_JSON --expected RETIRE_TOKEN
sudo python3 -I -B maintenance.py cleanup-plan
sudo python3 -I -B maintenance.py cleanup --expected CLEANUP_TOKEN
sudo python3 -I -B maintenance.py cleanup-plan
sudo python3 -I -B maintenance.py purge --expected NEW_CLEANUP_TOKEN
```

Retirement explicitly gives up rollback through that transaction while retaining the audit record. Pending/failed recovery cannot be retired. Live startup/app references remain protected even after retirement. `cleanup` moves eligible releases to root-only `retired-releases`; it does not delete data. `purge` rechecks current references and a fresh plan before permanently deleting eligible quarantined directories. It never deletes a release directly from the active release directory. Use the separate package/image workflow below for registered assets; no global Docker prune is performed.

## Package and image cleanup

Keep `lifecycle.py` beside the other three release tools. Package cleanup validates archives directly below `packages` and `retired-packages`. It protects packages referenced by deployment/uninstall records or staged releases, plus the newest two packages by default. Unknown or invalid archives are refused for inspection.

Image cleanup uses explicit registration, not a Docker-wide search or prune. Register only local UGREEN release tags whose exact NAS configuration IDs you have verified:

```sh
sudo python3 -I -B lifecycle.py register-image ugreen-nas-control-truenas:RELEASE \
  --image-id sha256:EXACT_NAS_CONFIGURATION_ID
sudo python3 -I -B lifecycle.py assets-plan
sudo python3 -I -B lifecycle.py assets-quarantine --expected ASSET_PLAN_TOKEN
sudo python3 -I -B lifecycle.py assets-plan
sudo python3 -I -B lifecycle.py assets-purge --expected NEW_ASSET_PLAN_TOKEN
```

`assets-quarantine` moves eligible packages into `retired-packages`. `assets-purge` deletes eligible quarantined packages and removes eligible registered image **tags**, without `--force`. It never deletes active-directory packages directly, unregistered tags, unrelated images or container data. Docker decides whether untagging can reclaim layers; shared layers and other tags can remain.

All Docker containers, including stopped containers, protect their image identity. Every app configuration, retained package, staged release and unretired deployment/uninstall record also protects its images. A reference through a different app tag still protects the same loaded image ID. Changed registered tags and stale plans are refused; image references are checked again immediately before removal. `--keep N` changes recent-package retention, with a minimum of one. Settings, TLS, raw Docker export tarballs and legacy native/admin bundles are outside this operation's scope.

## Uninstall and recovery

Uninstall stops the native services through their normal hooks, removes the four owned startup tasks and selected custom app, removes the owned runtime alert extension, and verifies that native services are inactive. Removing the alert extension restarts middleware. The normal fan stop hook restores firmware ownership. The ordered shutdown LED hook does not signal a host shutdown during ordinary service removal.

```sh
sudo python3 -I -B lifecycle.py status
sudo python3 -I -B lifecycle.py uninstall-plan
sudo python3 -I -B lifecycle.py uninstall --expected UNINSTALL_PLAN_TOKEN
sudo python3 -I -B lifecycle.py recover-plan UNINSTALL_TRANSACTION_JSON
sudo python3 -I -B lifecycle.py recover UNINSTALL_TRANSACTION_JSON --expected RECOVERY_PLAN_TOKEN
```

The default app is `ugreen-nas-monitor`; `--app` selects another installation. A complete owned native task set is required. Volumes must be explicit host binds or RAM mounts; named/anonymous Compose volumes must be migrated first because middleware removal can delete them. Uninstall refuses to stop shared native services if another app mounts the administration socket or native telemetry. Pending release/recovery work must be resolved first.

This uninstall preserves settings, TLS/access files, logs, images, packages, native releases, manager tools and audit records. It does **not** erase the data dataset. A durable root-only journal under `uninstalls` records the previous state before removal. Failure attempts automatic recovery; interrupted or failed recovery can be resumed with the commands above. Saved settings and TLS edited after uninstall cause recovery to refuse rather than overwrite those edits. Retained images must still match their recorded identity.

Recovery recreates the app and native tasks, restores their prior enable flags and commands, starts only the previously active optional services, and verifies health. TrueNAS may allocate new or reuse numeric task IDs. The tool records their mapping by task role in root-only `task-rebindings.json`; the updated manager uses that mapping so older release rollback records continue to work. Keep this file with the journals and use the updated manager after uninstall recovery. Externally removed or changed tasks are not silently adopted.

After deciding that recovery is no longer needed, explicitly retire its journal:

```sh
sudo python3 -I -B lifecycle.py retire-plan UNINSTALL_TRANSACTION_JSON
sudo python3 -I -B lifecycle.py retire UNINSTALL_TRANSACTION_JSON --expected RETIRE_TOKEN
```

Retirement retains the audit record but releases its cleanup protection. In-progress or failed uninstall recovery cannot be retired. Release cleanup, package/image cleanup and data deletion remain separate choices; destructive settings/TLS/dataset erasure is not implemented. Hardware-active uninstall/recovery and independently observed fan/LED/button behavior remain physical validation items.

## Signed distribution

`distribution.py` builds a flat, self-contained release directory containing a native package, Docker image export, all six release tools, corresponding source, license, operator guide and release notes. A signed manifest binds their exact hashes/sizes, image configuration ID, model/OS target, channel, sequence number, validity period and source provenance. The source archive includes tracked source and untracked port source, excludes ignored build output and the private port-plan record, and preserves the actual working-tree contents. Package scripts must match the source checkout. Rebuild binaries/images and run checks before packaging.

Signatures use OpenSSH's `ssh-keygen -Y sign/verify` with the fixed `ugreen-truenas-release` namespace. Verification uses an independently installed allowed-signers file and an explicit identity; trust files delivered inside a bundle are rejected. OpenSSH supports external key-revocation lists and multiple allowed keys for rotation. See the [OpenSSH signing and allowed-signers documentation](https://man.openbsd.org/ssh-keygen.1).

```sh
python3 truenas/release/distribution.py build \
  --package native-package.tar.gz --image-archive docker-image.tar.gz \
  --output signed-release --key /ABSOLUTE/EXTERNAL/SIGNING_KEY \
  --channel testing --sequence 1 --days 30
```

Keep private signing keys outside the checkout and distribution directory. A public key can be passed to `--key` when its private half is held by `ssh-agent`; the tool never copies private keys into artifacts. The initial local validation key is only a testing identity. Public release trust requires an agreed publisher key, independently communicated fingerprint, rotation/revocation policy and publication destination. A signature from an unknown key establishes no publisher identity.

An allowed-signers entry has this form (substitute the trusted public key):

```text
publisher namespaces="ugreen-truenas-release" ssh-ed25519 PUBLIC_KEY_BASE64
```

Provision that file through an already trusted channel, with a trusted owner and no group/other writes on the file or its containing directory. Bootstrap `distribution.py` itself from a trusted checkout or independently verified copy; do not execute a verifier downloaded beside an unverified release.

```sh
python3 /TRUSTED/distribution.py verify /downloaded/release \
  --trust /TRUSTED/allowed_signers --identity publisher --channel testing
python3 /TRUSTED/distribution.py stage /downloaded/release \
  --trust /TRUSTED/allowed_signers --identity publisher --channel testing \
  --output /PROTECTED/new-release --state /PROTECTED/accepted-releases.json
```

`verify` checks signature, target/channel, validity and every asset; it does not accept a release into persistent state. `stage` makes a private immutable copy, verifies that copy again and advances a locked acceptance checkpoint. Lower sequences and different signed content at an already accepted sequence are refused. Repeating the exact accepted content is allowed for recovery. `--minimum-sequence` enforces an independently supplied lower bound. An acceptance checkpoint is separate from runtime rollback: existing native release rollback remains available. Stable bundles require a clean committed checkout. Testing bundles explicitly record uncommitted source. Manifests expire after at most 90 days; expiry does not stop already installed services.

For HTTPS distribution, serve the unchanged flat directory from a static server or a GitHub Release's asset base URL:

```sh
sudo python3 /TRUSTED/distribution.py fetch \
  --url https://HOST/PATH/RELEASE/ --trust /TRUSTED/allowed_signers \
  --identity publisher --channel testing --minimum-sequence 1 \
  --output /mnt/services/ugreen-native/distributions/NEW_RELEASE \
  --state /mnt/services/ugreen-native/trust/accepted-releases.json
```

Create the protected destination/state parents first. The downloader verifies the manifest signature before requesting payloads, bounds each transfer to its signed size, verifies TLS and rejects HTTPS downgrades. HTTPS redirects are supported for release-asset hosting. `--ca` supplies an explicit CA file for a private distribution endpoint; `--revocations` supplies an independently trusted revoked-key list. No downloaded script runs during fetching or staging.

After verification, load `image.tar.gz`, then use the staged `manager.py` to plan/apply `native.tar.gz` with the SHA-256 from the signed manifest. Fetching does not load Docker images, update apps or enable hardware controls. Keep the signed directory, manifest/signature and acceptance checkpoint with the release evidence. Existing asset cleanup protects installed packages/images. Signed distribution retention is described below; standalone Docker exports use the opt-in registry described below.

Publication remains an explicit release operation: upload every declared asset plus `manifest.json` and `manifest.json.sig` unchanged, retain corresponding source/license, and announce the trusted key fingerprint separately. Use a new monotonically increasing sequence for each changed manifest. Do not reuse a sequence for a rebuilt or re-signed manifest with changed contents. The upstream Unraid publication workflow is unchanged; no public release, tag, registry push or signing secret is created by these local tools.

### Signed distribution retention

Use a trusted copy of the release tools together in one directory. Signed bundle cleanup is separate from Docker/package cleanup:

```sh
sudo python3 /TRUSTED/lifecycle.py distributions-plan \
  --trust /TRUSTED/allowed_signers --identity publisher \
  --state /mnt/services/ugreen-native/trust/accepted-releases.json --keep 2
```

Review the returned `retain`, `remove` and `expected` fields. Run `distributions-quarantine` with the same arguments and `--expected HASH` to move eligible directories from `distributions` to `retired-distributions`. Generate a fresh plan before using `distributions-purge` to delete quarantined directories. Purge never directly deletes a live distribution directory. Receipts remain in `distribution-cleanups`.

Cleanup authenticates every bundle and hashes every asset. It retains the newest requested number (at least one), all checkpoint manifests, and bundles referenced by app/startup configuration, non-retired recovery journals or retained native release directories. This deliberately retains different signing sequences containing the same protected native package. Expired signatures remain usable for cleanup authentication only; normal verify/stage/fetch still enforce expiry. Unknown files, invalid signatures, changed plans and quarantine collisions stop cleanup. Use separate inventories for different signing identities/channels; mixed or unrecognized content fails closed. Revoked or untrusted artifacts need separate operator investigation, not automatic deletion.

Keep the independent trust files and acceptance checkpoint outside distribution directories. Cleanup does not delete them, signing keys, source checkouts, settings, TLS files, standalone raw Docker exports or runtime packages/images. Restore an accidentally quarantined bundle by moving its unchanged directory back before purging. Re-run verification before executing any restored tool.

### Preparing public promotion

Before publication, record these release decisions in the release review:

- Publisher identity, independently announced key fingerprint, key custody/backup and rotation/revocation process.
- Destination and channel, monotonically increasing sequence, validity window and source/asset retention policy.
- A reviewed clean source commit containing the port, followed by fresh native/image builds, full `just check`, HTTPS tests and installation/rollback evidence.
- Hardware observation results for fan response, LED appearance, button behavior and active-control upgrade/rollback; explicitly disclose any remaining unobserved behavior.

Build the stable distribution from that clean commit, verify it with independently provisioned trust, and upload exactly the signed flat asset set. Verify the remote HTTPS download using a fresh protected acceptance state before announcing it. Retain the build logs, signed manifest, corresponding source/license and deployment receipts. Do not promote the local testing key to publisher trust implicitly. The build/fetch tools do not publish or create repository tags.

### Standalone image exports

Raw Docker exports have their own opt-in registry. Put an operator-owned `*.tar.gz` export in `/mnt/services/ugreen-native/image-exports` with root ownership and no group/other writes, then register its exact tag and image configuration ID:

```sh
sudo python3 /TRUSTED/lifecycle.py register-export \
  /mnt/services/ugreen-native/image-exports/RELEASE.tar.gz \
  --image ugreen-nas-control-truenas:RELEASE --image-id sha256:CONFIG_DIGEST
sudo python3 /TRUSTED/lifecycle.py exports-plan --keep 2
```

Registration checks the archive's Linux/amd64 image identity and records its complete SHA-256 and size. Cleanup never scans arbitrary paths or deletes unregistered exports. Review the plan, then use `exports-quarantine --keep 2 --expected HASH`; generate another plan before `exports-purge --keep 2 --expected NEW_HASH`. Quarantine moves eligible exports to `retired-image-exports`. Purge only deletes already quarantined files. The registry and prepared/completed receipts in `export-cleanups` remain as evidence.

Retention protects explicit archive paths, recent exports (at least one), and one reloadable archive for each referenced tag/identity pair. App configuration, stopped containers, native releases, retained packages and non-retired recovery records supply references. Duplicate exports for the same referenced tag/identity may be removed while another registered copy is retained. All registered files are rehashed before applying a plan; changed files, references, collisions and stale tokens stop cleanup. This does not remove Docker images, signed-bundle assets, runtime packages or settings. A quarantined file can be restored to `image-exports` before purging; never overwrite a file at the destination.

For build-machine exports outside this NAS registry, first verify the signed retained bundle independently, compare the complete export bytes and retain an audit record before removing any duplicate. A matching image configuration ID alone is insufficient to establish identical archive bytes. Distinct historical build exports remain manual review items until their recovery requirements are known.

### Authenticated private distribution

`fetch --token-file /PRIVATE/release-token` adds HTTP bearer authentication to the existing verified HTTPS download. Store one token in a regular file owned by root or the invoking user, mode 0600 or 0400, in a protected directory. An optional final newline is accepted. Keep it outside the checkout, signed bundle, source archive and evidence collection. Provision it through an already trusted channel; never put a token in the URL or command-line arguments.

```sh
sudo python3 /TRUSTED/distribution.py fetch \
  --url https://PRIVATE_HOST/RELEASE/ --token-file /PRIVATE/release-token \
  --trust /TRUSTED/allowed_signers --identity publisher --channel testing \
  --state /mnt/services/ugreen-native/trust/accepted-releases.json \
  --output /mnt/services/ugreen-native/distributions/NEW_RELEASE
```

The token is sent only over HTTPS to the initial host and port. Authenticated redirects must remain on that origin; cross-origin redirects and HTTPS downgrades fail before sending credentials. This intentionally excludes private hosting flows that redirect downloads to a different asset host. Public unauthenticated downloads retain their existing HTTPS redirect support. Signatures, expiry, asset bounds, independent trust and sequence checks remain mandatory; a successful login is not release authenticity.

HTTP authentication errors report only the status code, not server response bodies, reason strings or credentials. Missing/wrong tokens do not stage a release or advance acceptance state. Use `--ca` for an explicitly trusted private CA. The client does not refresh OAuth tokens, support Basic authentication, provision accounts or configure a public server. Choose a private host/reverse proxy that accepts bearer authentication without cross-origin redirects; decide token issuance, minimum privileges, expiry, rotation and revocation before production use. Avoid logging Authorization headers at the server. Rotate/revoke test credentials after validation.

### LED compatibility tests

From `backend/`, run `go test ./internal/led/parity` for the original Unraid shell goldens and `go test -tags truenas ./internal/led/chip ./internal/led/ledctl` for the TrueNAS LED implementation. The parity harness builds a separate Unraid-reference executable even when the outer test runner has the TrueNAS build tag; these goldens are not evidence of actual TrueNAS LED or fan behavior. The automated release-manager and host-service suites use offline fixtures. Stock-white panel behavior was also observed on the tested GT; the end-to-end terminal wrapper still requires a hardware run.

### TrueNAS Application Info

The standalone Compose installer supplies a native **Web UI** portal and **Notes**
with the verified hardware, the dashboard/native-helper separation, and support
links. Stock TrueNAS SCALE 25.10 does not accept an icon, source links,
catalog train, or app version override through Custom App Compose or the
public app update API. The app's own icon remains in the dashboard.

On 25.10.8, the custom-app create path reads Notes, but the update path for an
existing custom app does not refresh its Notes or portals. Do not edit the
private application metadata or reinstall solely to change the card. Catalog
metadata is a separate installation format, not a supported way to rebrand
an existing custom app.
