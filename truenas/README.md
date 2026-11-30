# TrueNAS port development

See the [project README](../README.md) and [TrueNAS changelog](../CHANGELOG.md) for supported hardware and current release status. For terminal installation and recovery tooling, see the [release guide](release/README.md).

The monitoring-only examples below are development tools, not the full application install.

First target: UGREEN DXP4800 GT on TrueNAS 25.10.8. The monitor reuses upstream's case front, styles, icon and translations. The four chassis positions show occupancy from the optional native inventory publisher. A dash marks a bay whose inventory is unavailable. With the optional native panel sampler, the diagram paints the six controller-reported LED colours and brightness levels. Updates are snapshots every five seconds. Temperature channels include k10temp, the amdgpu edge sensor, and Ethernet PHY and MAC sensors. Fan readings, when exposed by a selected hwmon driver, retain their kernel labels. Missing readings use a dash. A failed poll clears the previous sample.

## Mac development

Build in a development checkout. Stage builds and collect hardware-test results in a dedicated dataset on the test NAS.

Run `just setup && just check` for the complete repository checks, including the TrueNAS fixtures. `just truenas-check` runs just the port checks: browser bundles and preview, PHP endpoints, native Python fixtures, browser behavior, shell lint/format checks, tagged Go lint and tagged fan race tests. The locked web dependencies include JSDOM; Bun runs the browser fixtures without a separate Node installation. The default Nix development shell supplies Python for the native publisher tests. Hardware access and Docker are not required by this recipe; run the HTTPS container test separately.

From the repository root, run `php truenas/tests/monitor.php` for the passive reader checks. Run `bun truenas/preview.ts` to generate a self-contained fixture preview at `.build/truenas/monitor-preview.html`. For the upstream full-interface baseline, run `just harness dxp4800-gt`.

To build the amd64 development image in a Docker-enabled environment:

```sh
docker buildx build --platform linux/amd64 --load -t ugreen-nas-control-truenas:monitor-dev -f truenas/Dockerfile .
UGREEN_DATA_DIR=/mnt/POOL/Apps/ugreen-nas-control/data docker compose -f truenas/compose.yaml config
```

The Dockerfile pins both base-image digests and uses Bun 1.4.4, matching the repository toolchain. Refresh these pins deliberately and repeat the build, fixture and HTTPS checks when updating them.

On the Mac, explicitly select OrbStack with `docker --context orbstack buildx build --builder orbstack --platform linux/amd64 --load -t ugreen-nas-control-truenas:monitor-dev -f truenas/Dockerfile .`, then run `bash truenas/tests/https-smoke.sh`. An optional first argument selects another local image tag. The test binds only to loopback and verifies the temporary certificate against its IP subject alternative name; it does not skip TLS verification. It checks anonymous and incorrect-password rejection, authenticated assets and telemetry, empty history without a publisher, license/credits, GET-only API enforcement, invalid queries, response headers and container isolation. It restarts and recreates the container, checking unchanged TLS/password files and retained access-log entries. All temporary containers and credentials are removed. The log is `.build/truenas/https-smoke.log`.

## Planned TrueNAS validation

The Compose file defaults to a local development image. Set `UGREEN_IMAGE` to the tested versioned tag or digest when rendering the manifest; use the prior value to render a rollback. Load a tested image on the target or use a published version when available. The Custom App wizard portal should use the node address, HTTPS and host port 38443. Verify the Apps card opens that endpoint on 25.10.8 before release.

```sh
UGREEN_IMAGE=ugreen-nas-control-truenas:monitor-dev \
UGREEN_DATA_DIR=/mnt/POOL/Apps/ugreen-nas-control/data \
  docker --context orbstack compose -f truenas/compose.yaml -f truenas/compose.gt-tach.yaml config
```

This renders the base manifest and telemetry mount only. Preserve the installed app's verified host bindings, LAN address, authentication mode and portal when updating an existing installation; do not replace that configuration with the base example.

Set UGREEN_DATA_DIR to the app directory on the intended SSD dataset, or substitute its verified absolute path in the YAML installer. Prepare the config subdirectory with a certificate and matching key for the NAS hostname (`tls.crt`, `tls.key`) and an Apache bcrypt password file (`users.htpasswd`). Generate the password file interactively with `htpasswd -cB users.htpasswd USERNAME` for the first user. Use `-B` alone for additional users. Grant the container identity 33:33 read access to those files and write access to the separate logs directory. The app writes access and error logs under the logs subdirectory of UGREEN_DATA_DIR. The Compose service disables Docker’s separate container log, which otherwise follows the engine storage location. Check the backing pool for TrueNAS Apps image storage separately before deployment. The web app reads existing snapshots. The native publisher keeps up to 24 hours of passive fan readings in RAM for the current boot.

The default manifest reads the DMI product name and checks the container’s normal read-only sysfs view for these temperature channels. If a sensor is hidden or if tachometers are needed, select the host hwmon devices explicitly. Explicit mounts replace automatic discovery. Identify the host directory for each desired sensor by its name file. Add the following entry to the service volumes and replace N with the actual kernel index. Check the driver name again after a kernel update or reboot. A second selected hwmon device can use target hwmon1 for fan RPM. The collector reads inputs only and never starts a control daemon.

On the DXP4800 GT, the internal diagram can also display per-stick RAM temperatures. An optional read-only bind of a verified `jc42` or `spd5118` hwmon directory to `/host/sys/class/hwmon/dimm-slot-1` or `dimm-slot-2` associates that sensor with the corresponding physical stick. Confirm the sensor-to-slot mapping before adding a mount; do not infer it from hwmon enumeration order. No badge appears for an unmapped, sensorless, or unavailable stick.

```yaml
- type: bind
  source: /sys/class/hwmon/hwmonN
  target: /host/sys/class/hwmon/hwmon0
  read_only: true
  bind: { create_host_path: false }
```

The runtime image contains no upstream control executables or plugin installer. An optional authenticated control bridge delegates supported settings and service operations to the native administration socket. Upstream development continues on its original release channels. See the root LICENSE, README credits and docs/third-party.md for attribution.

## GT tachometer development

The one-shot gt-tach binary uses the upstream IT5571 reader on the Linux host. It checks GT identity, ACPI ownership and chip identity, takes the upstream host locks, and reads CPU fan1 and case fan3. A run prints JSON. The optional --publish mode atomically replaces /run/ugreen-nas-monitor/tach.json in an existing root-owned runtime directory. Both fans must be readable for a sample to succeed. A monitoring app with that directory mounted read-only at /host/run/ugreen-nas-monitor accepts samples for 15 seconds. Mount the directory so an atomic replacement is visible. The base app operates independently of the collector.

For GT hardware tests, create `/run/ugreen-nas-monitor` as root with mode 0755 after boot, then run the verified host collector once with `--publish`. Include the optional directory mount when rendering the app manifest:

```sh
UGREEN_DATA_DIR=/mnt/POOL/Apps/ugreen-nas-control/data \
  docker compose -f truenas/compose.yaml -f truenas/compose.gt-tach.yaml config
```

The monitor polls every five seconds. A one-shot reading expires after 15 seconds and clears on the next successful poll unless another fan source is available.

From the repository root, this build runs the tagged fan and LED chip tests and exports both Linux/amd64 binaries (`gt-tach` and the TrueNAS-tagged `ugreen-nas`) to the Mac. It does not launch the helper or install it on a host.

```sh
docker --context orbstack buildx build -f truenas/Tachometer.Dockerfile --output type=local,dest=.build/truenas/tach backend
```

The reported units follow upstream's tachometer interpretation. Comparing them with an independent reference on the DXP4800 GT remains part of hardware validation.

### Live hardware test on a supported NAS

The optional GT host sampler runs for the current boot. From the NAS test workspace, run `sudo sh truenas/test-live-tach.sh /absolute/path/to/gt-tach EXPECTED_SHA256` using the SHA-256 from the Mac build. It verifies a private executable copy on the test pool and publishes readings into RAM every five seconds. The web container consumes the read-only directory. Stop sampling with `sudo systemctl stop ugreen-gt-tach-test`. At the next boot the web app can start with an empty sample directory. Fan monitoring resumes when the sampler starts again.

To check the front panel on a GT with a kernel DesignWare adapter, load the stock i2c-dev module for this boot with `sudo modprobe i2c-dev`, then run `sudo flock -w 3 /run/ugreen-led-i2c.lock python3 truenas/test-led-readback.py`. The check validates the MCU identity and the checksum of each status register. Channel labels follow the upstream register order. Physical bay assignment needs a separate visual check.

The hardware test used app name `ugreen-nas-monitor`, a locally built image with pull policy `never`, and the NAS LAN IP as both the published host IP and the portal host. TrueNAS Apps returned a Web UI portal URL that served the authenticated HTTPS endpoint on port 38443. For an image update, retain the config and logs mounts and apply the new image tag through Edit. To roll back, select the previous locally available tag. Apache rotates access and error logs independently in four 1 MiB slots per stream.

For password-free access to the read-only monitor on a trusted LAN, bind the published port to the NAS LAN address, set the monitor environment variable `MONITOR_TRUSTED_SUBNET` to the allowed client subnet, and set the service command to `["apache2", "-DFOREGROUND", "-DLAN_MONITOR"]`. Every device on that subnet can view telemetry. This mode is independent of TrueNAS login sessions. The default configuration uses HTTP Basic authentication over HTTPS.

### Native lifecycle on the test NAS

The installer creates the TrueNAS Post Init task **UGREEN GT native telemetry**, to launch `ugreen-gt-telemetry.service`. The task pins the SHA-256 of `native/start-telemetry.sh` and passes the release directory and expected collector digest to it. The release directory is root-owned with mode 0700, and the collector is root-owned with mode 0500. Updating either pinned file requires updating the task digest. Inspect status with `systemctl status ugreen-gt-telemetry`. Disable the Post Init task and stop the unit to disable native fan sampling. The older test helper is for isolated runs.

### Front-panel integration

A separate TrueNAS Post Init task starts `ugreen-gt-panel.service` independently from fan telemetry. It selects the GT's native AMDI0010:00 I²C adapter and uses the upstream LED lock. Each complete read validates the controller identity and six register checksums, then replaces `panel.json` in RAM. The web process reads that snapshot through its existing read-only mount. Samples older than 15 seconds and partial or malformed samples clear the indicators. The displayed bay labels use the upstream register order; physical bay mapping is pending.

On the GT, the native sampler also reads the mainboard and controller CPU temperatures using the upstream IT5571 register map. The dashboard uses the original mainboard and chip-sensor labels. Fan duty percentage is reported only in manual mode because the register retains the last manual setting while firmware controls the fan.

The native sampler publishes firmware-curve selection for each fan and the IT5571 watchdog enable flag alongside RPM. The Fans panel uses the original Automatic (BIOS) and Manual labels. A missing control sample still permits RPM display. The 15-second expiry applies to both.

For a one-shot inspection of firmware fan-curve selection and the watchdog enable flag, use a build of `gt-tach --inspect` on the GT. This diagnostic takes the same ownership checks and locks as the tachometer reader. It does not feed or change the watchdog.

**Watchdog recovery on the DXP4800 GT:** The Overview card reports the running embedded-controller timer, not the saved BIOS setting. The fan service disarms an active timer it was feeding when it stops normally, so an unattended timer does not reset the NAS. Restarting the service or dashboard does not re-arm it. If the watchdog is enabled in firmware, use an orderly reboot from TrueNAS during a maintenance window and check the Overview card again after fresh readings arrive. If it still says Not armed, record the firmware version and status for the port maintainers; do not assume it is protecting the machine. The port does not expose a live re-arm command. Do not use a generic Linux watchdog device as a substitute: it can control a different timer and opening it can start a countdown.

The bounded `native/test-power-led.py` test uses the upstream native LED CLI to lower a steady power indicator's brightness and restore the initial value in a finally block. On the test GT the write was acknowledged but readback stayed at 180 instead of 90. The original power state was verified afterward. An isolated alternate-checksum test likewise returned an acknowledgement with unchanged brightness. Active controls are pending confirmation of the effective write protocol and controller ownership.

The sensor view uses the same group headings, rows and temperature badges as the Unraid plugin. For live Ethernet bond roles and negotiated speeds, bind each monitored host interface directory (for example, `/sys/class/net/enp4s0`) read-only at the corresponding `/host/sys/class/net/enp4s0` path. The monitor uses the kernel interface name when bond metadata is unavailable. Bond roles can change during failover.

To show an SSD in the upstream **NVMe SSDs** sensor group, bind its controller directory (for example `/sys/class/nvme/nvme0`) read-only at the matching `/host/sys/class/nvme/nvme0` path with `create_host_path: false`. The monitor displays the Linux controller ID, model, composite temperature and any additional numbered sensor temperatures exposed by the kernel. A missing composite value is displayed as a dash. Physical M.2 slot numbering requires separate verification.

The supervised native GT case-fan test is `sh truenas/native/test-case-fan.sh /path/to/gt-tach /path/to/ugreen-nas`, run as root with verified binaries on a dedicated dataset. It needs both firmware curves active, the watchdog idle and no previous upstream BIOS snapshot in RAM. It exercises the case fan at full duty for four seconds, checks controller readback, and restores firmware control. The unit also runs restore on exit. Pass `--test-interruption` as a third argument to exit the test process during manual mode and verify that the independent systemd exit hook restores both fans. This is a hardware test separate from the dashboard.

### Native fan curves on TrueNAS

Build the upstream CLI from `backend` with `CGO_ENABLED=0 go build -tags truenas -o ugreen-truenas-curve ./cmd/ugreen-nas` on Linux/amd64. This build reads the native profile at `/run/ugreen-native-settings/fan.cfg`. The hardware-test unit supplies that file from its own mount namespace. It uses the upstream curve engine, GT limits, emergency handling and hardware locks. Starting the daemon requires `fan_control="1"`. Omitting the opt-in on reload selects firmware mode.

The supervised test runner also accepts `--test-curve` and `--test-missing-cpu` with the tagged CLI as the second binary. Both run the actual daemon with temporary, high-duty test curves, compare targets with independent EC readback across ticks, stop the daemon and verify firmware handback. The second mode hides the native CPU sensor only within the test unit.

For SATA temperature input, `native/start-disk-temperatures.sh RELEASE_DIR SHA256` starts a per-boot timer for the root-owned `disk-temperatures.py` in that directory. When a SATA drive is present, the collector asks TrueNAS Reporting for its recorded disk temperatures. It never calls `disk.temperatures` or starts a SMART query. The daemon checks the sample timestamp and Linux disk sequence number before accepting it. If the snapshot is absent, too old, or for a replaced disk, the upstream curve engine uses the remaining available inputs. NVMe is read independently through hwmon. Testing with a physical SATA disk, including standby, remains pending.

### Read-only hardware inventory and history

The optional native inventory timer invokes the upstream CLI's `fan hardware`, `fan info`, `fan conflicts` and `fan history` readers. It also reads the existing daemon, watchdog, saved calibration and configuration files when visible to the service. It publishes snapshots into `/run/ugreen-nas-monitor` using atomic replacement. The monitor consumes the same read-only directory mount as the fan and LED samplers. The publisher has no fan, LED or watchdog write command.

The front view shows detected SATA devices by the upstream GT ATA-port map. Unidentified bays display a dash. The inside view uses DMI inventory and the upstream PCI-to-M.2 mapping. The original GT note explains the assumed physical slot numbering. Duplicate DIMM locators leave socket placement unknown, while the System panel lists both records. The rear view shows the case fan and both 10G socket positions. Linux interface roles and traffic rates are shown separately until physical jack mapping is verified.

Stage `read-inventory.py`, `passive_history.py` and the TrueNAS-tagged `ugreen-nas` CLI in a root-owned 0700 release directory on Services. The per-boot launcher takes that directory and three SHA-256 digests in order: publisher, CLI, passive history module. It verifies the ownership and digest of all three before starting the timer. No inventory timer installation is needed to exercise the offline views.

The running fan daemon supplies history from its RAM rings. When the CLI confirms that daemon is stopped, the publisher serves observed GT tachometer readings from a bounded SQLite database under /run. The hour view retains one observation per ten-second bucket, and the day view averages readings within each minute. The passive chart labels the embedded-controller temperature separately. Duty is available only when the controller reports a manual output. Missing readings leave gaps. Rebooting clears these samples. The UI reads the selected one-hour or 24-hour range when the history panel is open. Stopped, empty, expired and unavailable history have distinct handling. The active configuration inside a test unit's private mount namespace is visible only to that unit. The settings rows describe the configuration file visible to the publisher; controller flags and current daemon targets are reported separately.

Display preferences are saved in the current browser. Sensor readings and history support Celsius and Fahrenheit. The diagnostic download uses Celsius and includes the observed controller state, hardware inventory and available fan-daemon information.

Mac checks from the project root:

```sh
python3 truenas/tests/read-inventory.py
python3 truenas/tests/passive-history.py
python3 truenas/tests/curves.py
php truenas/tests/monitor.php
php truenas/tests/inventory.php
php truenas/tests/read-only-api.php
php truenas/tests/source-health.php
```

The DOM regression test expects the i18n and monitor bundles in `.build/truenas`. After `bun install --frozen-lockfile` in `web`, run it with `UNC_JSDOM="$PWD/web/node_modules/jsdom" bun truenas/tests/read-only-views.cjs`. Generate the standalone fixture preview with `bun truenas/preview.ts`.

Build both bundles before running the complete browser fixture suite:

```sh
bun build web/src/features/nas/i18n/index.ts --target browser --format iife --outfile .build/truenas/i18n.js
bun build truenas/monitor.ts --target browser --format iife --outfile .build/truenas/monitor.js
bun truenas/preview.ts
for test in truenas/tests/*.cjs; do UNC_JSDOM="$PWD/web/node_modules/jsdom" bun "$test" || exit; done
```

Native lifecycle tests require Linux and the complete checkout: the LED parity tests use `web/tools/harness`, and the CLI tests read `docs/cli.md`. A backend-only mount is insufficient. From the Mac project root, run the following in an isolated OrbStack container with no hardware devices or privileged access:

```sh
docker --context orbstack run --rm \
  -v "$PWD:/src:ro" -v ugreen-port-go-cache:/root/.cache/go-build \
  -w /src/backend golang:1.27.3 sh -c \
  'go test -tags truenas,testhooks -count=1 ./... &&
   go vet -tags truenas,testhooks ./... &&
   LEDCTL_PARITY=1 go test -tags testhooks -count=1 ./internal/led/parity &&
   go test -race -tags truenas,testhooks -count=1 ./internal/fan/... ./internal/led/chip'
```

These fake-controller tests cover software lifecycle and recovery contracts. They do not establish physical RPM calibration, LED mapping, watchdog expiry under hardware failure or recovery after a NAS reboot. Keep hardware controls opt-in and distinguish those observations from fixture results.

## Native control and MQTT development

The TrueNAS-tagged CLI now reads `/run/ugreen-native-settings/fan.cfg`, calibration and mapping files in that same settings directory, and custom inputs under `sensors.d`. Keep the persistent source directory on an SSD dataset, root-owned with mode 0700, and `fan.cfg` mode 0600. All ancestor directories must be root-owned and must not permit group/other writes. The older user-owned DasDos staging ancestry does not satisfy this stricter control launcher; use a dedicated root-owned dataset directory. Bind the entire settings directory so atomic replacements remain visible. The bounded hardware-test runner was updated for this layout.

`python3 -I -B truenas/native/control-service.py RELEASE SETTINGS SHA256` validates paths and the native executable and prints a systemd command plan. `--start` explicitly starts it for this boot. It does not invent a curve or opt-in: `fan_control="1"` is still required by the daemon. Existing daemon state or a PID file requires inspection before starting. A saved BIOS snapshot is reusable only when its hash matches the receipt from a successful managed firmware restore; an unverified baseline requires inspection. The unit grants only the port device and RAWIO capability, restores firmware through ExecStopPost, and does not automatically restart after a crash. This restore path passed systemd normal-stop and SIGKILL tests using a fake executable; that test does not establish physical watchdog effectiveness. No active control Post Init task is installed by the planner.

Use `--service mqtt` for the publisher plan/start. This unit has no physical devices or capabilities, retains network access and accesses the local middleware socket for enabled actions. MQTT keeps the original settings and command guards. Reboot/shutdown use `system.reboot`/`system.shutdown`; catalog-app updates use `app.upgrade`; custom-app image updates use `app.pull_images`. Catalog updates retain the `plugin` category and custom apps retain `container` for existing consumers. The `app` command target accepts either kind with its corresponding opt-in. Arbitrary names and updates not advertised by middleware are rejected. No broker credentials are supplied by the project.

Native MQTT state adds `platform="truenas"` and `pool_activity` for ZFS scrub/resilver progress. Storage reports ZFS pool capacity, notifications come from `alert.list`, and update availability comes from `app.query` and `update.status`. Unraid parity is marked unavailable; ZFS operations are not mislabeled as parity. Native fan snapshots expire after 15 seconds and are read without opening the controller. Immediate fan notifications retain the system log. The native alert-source extension adds persistent cooling/service faults to the TrueNAS alert center; see below.

Run `native/test-control-service.py ROOT_OWNED_EXECUTABLE_WORKSPACE` as root on a systemd host for the fake lifecycle test. Run `native/test-mqtt.py BINARY SHA256` on the GT for an isolated loopback MQTT fixture with devices hidden. It uses temporary settings and does not connect to a user broker. Neither fixture installs a persistent service. The MQTT fixture normally tests an expired command; adding `--reboot` sends a valid command and reboots the NAS. The feature-by-feature backlog is in `FEATURE-PARITY.md`.

### Persisting a native fan profile

`native/settings.py preview RELEASE SETTINGS SHA256 PROFILE.json` uses the verified CLI's upstream profile parser in a device-free systemd unit. It returns the profile token and current settings SHA-256. Apply the same file with `native/settings.py apply RELEASE SETTINGS SHA256 PROFILE.json --token TOKEN --expected-sha256 SETTINGS_SHA256`. It refuses a changed profile or changed settings, preserves control opt-in and MQTT values, takes a root-only lock, writes a backup, and atomically replaces the configuration with fsync. A running native daemon sees the replacement on its next settings read. Importing a profile never enables control by itself, matching upstream profile behavior.

The apply result names a backup and the new settings hash. `native/settings.py rollback RELEASE SETTINGS SHA256 BACKUP --expected-sha256 CURRENT_SETTINGS_SHA256` restores that backup and backs up the replaced version. Rollback accepts only backups in the same protected settings directory. Initialize the directory and a private `fan.cfg` with `fan_control="0"` before using this workflow. No service is started by preview, apply or rollback. The live fixture `native/test-settings.py RELEASE SHA256 ROOT_OWNED_WORKSPACE` exercises the production CLI with temporary settings, never the installed control configuration.

The button handler in a TrueNAS build retains upstream hold duration, boot grace, confirmation and opt-in checks, and requests shutdown through middleware. Native button tests use fake input frames. Its notification goes to the system log. LED settings now resolve to `/run/ugreen-native-settings/leds.cfg`; supervised LED service integration is implemented; physical write verification remains unfinished.

## Authenticated native administration

Open `/admin.html` from the monitoring About panel. Administration always requires the existing `users.htpasswd` credentials over HTTPS, including in LAN monitoring mode. It provides fan/MQTT enable settings and start/stop controls, upstream JSON profile export/import, presets, preview/apply and whole-configuration rollback. Advanced profile fields use the upstream validator. Password fields preserve the saved MQTT password when left blank; clearing it is explicit. MQTT connection/permission changes require restarting an existing publisher. The administration page includes a curve chart and editable temperature/duty points for legacy and per-channel curves. It reuses upstream parsing/validation and preserves unrelated profile fields; copying a curve into the profile invalidates its preview. The page is currently English; translations remain backlog.

The optional `compose.control.yaml` overlay binds `${UGREEN_NATIVE_DIR}/api` read-only at `/control`. Set `UGREEN_NATIVE_DIR` to the protected native root (default `/mnt/services/ugreen-native`). The native bundle and settings must be installed first; the overlay refuses to create a missing source directory. The persistent socket directory prevents a container-start race after reboot; telemetry and history remain RAM-backed. The web process cannot read the root-only configuration directly.

The verified `native/bootstrap.py RELEASE SETTINGS SHA256` starts the administration service and only fan/MQTT/LED/button services explicitly enabled in saved configuration. A digest-pinned Post Init task runs this bootstrap. Separate tasks run telemetry, panel and inventory; inventory receives the same settings directory read-only. The current installed defaults are `fan_control="0"`, `mode="bios"` and `mqtt_enabled="0"`. Enabling at boot and starting now are separate actions; stopping a service does not clear its boot flag.

The Unix socket accepts root and the web UID 33. The HTTP bridge requires authentication, same-origin HTTPS JSON requests and its custom request header. The native API accepts only defined profile/settings/service actions, checks stale configuration hashes, and protects updates with a lock and atomic backups. No arbitrary command or host-path endpoint is exposed. The fan stop hook verifies the executable digest before restoring firmware and records the restored baseline hash; failed restores do not authorize reuse. Fake-device lifecycle tests do not establish physical watchdog performance.

Local checks include `just check`, the OrbStack HTTPS smoke test (authenticated and LAN monitoring modes), administration DOM/API fixtures and the native private-settings fixture. Physical fan calibration/watchdog behavior, LED write response and mapping, and button behavior remain observation items.

### LED and button services

The administration page exposes LED boot enable, start/stop, upstream LED settings as a JSON string-value object, and independent LED backups/rollback. Saved settings go to root-only `leds.cfg`; changes to a running supervisor are picked up within five seconds. LED settings are separate from the fan profile. Missing enable flags default to off. The upstream settings include manual/status modes, colors, brightness, effects and night schedules; a status-owned LED cannot simultaneously be selected for an effect.

The `native/led-service.py` supervisor runs the existing LED CLI: apply settings, start status/effect workers as configured, and run schedule/alert ticks each minute. All workers remain in the systemd service cgroup. Stopping ends effects/activity and reapplies saved manual settings using upstream stop behavior; it does not claim to recover an unknown original GT LED state. The GT service gets only its detected AMDI0010 I²C adapter. Physical write response remains unverified. The native status publisher supplies pool health/error counters, existing SMART alerts, cached SATA temperatures, pool scan membership and alert thresholds. The LED engine retains kernel I/O activity. Standby and raw SMART attribute counters remain unavailable; their absence is not a healthy/awake confirmation.

Button settings retain `panel_power_shutdown` and `panel_power_hold` (1–3 seconds). The native service invokes `panel power-action` with read-only `/dev/mem` access and the TrueNAS shutdown adapter. Existing upstream model confirmation, unreadable-register checks, release-before-arm and 60-second startup grace remain in force. Restart after changing the hold duration or disabling a running button watcher; saving the boot flag alone does not stop a running service. No physical press or shutdown was exercised by software fixtures.

The live `native/test-peripheral-services.py ADMIN_BUNDLE ROOT_OWNED_WORKSPACE` uses fake executables, denies devices/capabilities, verifies mode/effect/schedule invocation, atomic settings reload and service stop, and leaves the real LED/button services inactive. Physical observations remain in the port plan.

### Native LED status and fan forms

The read-only `ugreen-native-status.service` publishes a versioned snapshot under `/run/ugreen-native-status` every ten seconds. It queries `disk.query`, `pool.query` and `alert.list` with bounded timeouts. Failed sources clear their data; the LED consumer rejects malformed, future-dated or more than 30-second-old snapshots. Only disks belonging to a scanning pool receive its scrub/resilver indication. ZFS states keep their native names, and scrub/resilver is not reported as Unraid parity. Dismissed alerts are excluded; the existing warning/critical threshold applies.

Once a minute, the publisher can reuse existing SATA temperature samples through `reporting.netdata_graph`. It never calls `disk.temperatures`, runs SMART commands or opens a block device. Temperature samples expire after ten minutes and are tied to the kernel disk-generation identifier to prevent reuse after hot replacement. Native bay JSON adds `standby_known:false`; the legacy `standby` boolean is not evidence that a drive is awake. SMART warnings here represent TrueNAS's existing alerts and ZFS error counters, not a fresh SMART test or raw attribute scan. Serial numbers and alert text are omitted from the public snapshot. SMART acknowledgements use a hashed stable drive identity; an unknown identity cannot reuse an old acknowledgement.

The administration page reports source freshness and offers fan forms for mode, safety thresholds, quiet hours, temperature inputs and response settings for CPU/case and existing per-channel groups. Load the current profile, load the forms, edit values, then copy the edited fields back into the profile. Preview/apply is still required to save. Untouched fields, curves, job rules and advanced settings are preserved. Stale form state is rejected; range and input validation reuse upstream rules. Background-job forms remain pending native job adapters.

### Pool maintenance fan rules and graphical LEDs

The fan settings form exposes a combined ZFS scrub/resilver rule. Existing `job_parity` / `job_parity_pct` profile fields select `off`, a minimum duty floor, or a boost in percentage points for case fans while any pool scans. Native builds read the passive status snapshot; they do not invoke middleware on the fan tick. Missing, failed, future or older-than-30-second pool status ends the override and returns to normal curves. Existing quiet-hours and emergency priorities still apply. Dashboard/history records identify `pool_scan` as ZFS scrub/resilver, with modifier bit 128. Imported mover settings survive export/save but do not detect a nonexistent TrueNAS mover. Per-pool selection and separate scrub/resilver rules remain refinements.

The LED form includes manual/status mode, per-channel color pickers and brightness sliders, blink/breath timing, status indications, effects and night schedules. Existing additional disk/network channels are included. Only edited fields are copied into the LED JSON; advanced mapping and SMART acknowledgement values survive unchanged. Copying is local to the form; **Save LED settings** performs the existing authenticated, stale-checked update. A running LED service reloads saved settings within five seconds. Status-owned LEDs cannot also be assigned to an animated effect. Unsaved fields are marked, and empty upstream values retain their default behavior. Physical LED response, standby detection and final trusted-browser visual review remain separate checks.

### Native alert center and shutdown LEDs

`native/ugreen_alerts.py` registers TrueNAS hardware alert classes: critical cooling faults (driven fan stalls, unapplied emergency cooling, missing controller status or an enabled controller that is inactive) and warnings for inactive enabled MQTT/LED/button services. It reads saved opt-ins and existing daemon state, never hardware. `stall_notify=0` is respected. Stable keys preserve native dismissal/restore behavior; healthy source results clear resolved conditions. Checks use TrueNAS's alert-source scheduling and have a five-minute startup grace. Short transients and early-boot events remain available through the existing immediate journal notifications. Native alert records also feed the existing LED-status and MQTT adapters.

TrueNAS has no generic plugin-alert creation API. `native/host-integration.py` copies the installed alert-source tree into RAM, adds the verified extension and bind-mounts that tree read-only at the source import directory. The `/usr` system dataset remains read-only and unchanged. Task 7 recreates this runtime mount on boot, then schedules a middleware restart after POSTINIT returns. The reload worker probes registration and unmounts the extension and restarts baseline middleware if registration fails. This is a version-sensitive extension, validated on the installed TrueNAS version; revalidate it after OS upgrades. Manual rollback is to stop the reload timer, unmount `/usr/lib/python3/dist-packages/middlewared/alert/source`, restore the previous task-7 bundle and restart middleware. Merely unmounting does not unload classes from the current Python process.

`ugreen-native-shutdown-led.service` is a dormant oneshot with `RemainAfterExit`. Its stop hook runs after the LED service stops and before shutdown/mount teardown. Both the hook and native CLI distinguish a real shutdown/reboot transaction from an ordinary service stop. Signaling requires saved `shutdown_blink=1` and an explicit override of the default preserve-LEDs shutdown preference. It is independent of the normal LED service opt-in. The graphical form exposes this flag, color and blink/breath selection. Existing brightness/night rules and power-off behavior are preserved. No saved opt-in means no LED operation. The CLI digest, narrow I²C device access and release mount dependencies remain enforced. Physical shutdown indication and power-on recovery still need observation.

### Release installation and recovery

The [release workflow](release/README.md) provides verified packages, read-only plans, fresh custom-app installation, task discovery, upgrades, automatic recovery and explicit rollback. It preserves settings and TLS/access files, rejects stale plans and records interrupted transactions. See that guide for supported versions, bootstrap compatibility, retained artifacts and remaining distribution/migration work.

### Saved profiles, boot recovery, and removing host integration

The dashboard is an editor, not the owner of the hardware processes. Saved
fan and LED files and boot opt-ins are stored in the protected native
settings dataset. The TrueNAS Post Init tasks read the latest saved profile
when that pool is available. There is no Docker dependency or second copy of
the profile in the startup scripts. Stopping or removing the dashboard in
TrueNAS Apps leaves the native profiles, services and tasks intact. This
behavior is distinct from the full lifecycle uninstaller. Startup ordering
must be tested on each supported TrueNAS version; it does not apply during
BIOS/firmware startup or before the settings pool is available.

On a real shutdown or reboot, native LED workers exit without reapplying
manual colors by default, including when a shutdown effect was previously
saved. To run the shutdown effect instead, disable the preservation option
in TrueNAS host integration and enable the effect. Firmware or power loss can change or clear the hardware state
until the saved profile loads again. Fan configuration is never reset, but
when the controller exits the firmware must take over cooling. Holding a
fixed last duty after the daemon dies is not a safe fallback.

Boot checks whether the opted-in fan service survives initial startup. When
the exact signed transient unit fails with SIGKILL during this check, the
boot path may attempt one recovery per boot, only after the existing
firmware handback has succeeded and no active daemon state remains. A second
failure, unexpected result, or unverifiable restore leaves firmware control
in place and is logged. Routine deployment and individual service starts do
not have an automatic crash-restart policy.

To remove only the TrueNAS integration, open **Settings → TrueNAS host
integration → Review removal of native services** before removing the
dashboard. The plan validates the current release and owner-matched startup
commands and requires confirmation. It stops native timers/services,
verifies the cooling handback, removes the native boot tasks, and removes
the runtime alert overlay. TrueNAS management may reconnect while middleware
unloads the alert extension. The dashboard, saved curves, LED profiles,
credentials, data, and release files remain. If cleanup only partially
completes, inspect the `ugreen-native-host-cleanup.service` journal and use
the host CLI to review the remaining integration. Reinstall the signed
package to restore services and reuse saved profiles.

If the dashboard has already been removed, a TrueNAS administrator can run
the same plan from SSH using the installed verified release. Locate the
release and settings paths in the UGREEN administration Post Init task, and
use that task's binary SHA-256:

```sh
sudo /usr/bin/python3 -I -B /PATH/TO/RELEASE/admin/host-integration.py cleanup-plan /PATH/TO/RELEASE/native /PATH/TO/settings SHA256
sudo /usr/bin/python3 -I -B /PATH/TO/RELEASE/admin/host-integration.py cleanup /PATH/TO/RELEASE/native /PATH/TO/settings SHA256 PLAN_TOKEN
```

Neither command requires Docker; only the second changes the system. Saved
profiles are retained deliberately in both UI and CLI cleanup. Do not use
global Docker pruning or remove the whole dataset to uninstall integration.
