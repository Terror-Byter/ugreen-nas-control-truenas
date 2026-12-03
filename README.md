# UGREEN NAS Control for TrueNAS

An unofficial TrueNAS SCALE port of [UGREEN NAS Control](https://github.com/ugreen-nas-control/ugreen-nas-control). It brings the original interface for fan control, front-panel LEDs and hardware monitoring to TrueNAS, with TrueNAS-specific storage readings and alerts.

**Status: [experimental beta](https://github.com/Terror-Byter/ugreen-nas-control-truenas/releases/tag/v2026.11.30-beta.1).** Fresh installs only, on the verified hardware and TrueNAS release below. The full terminal install and rollback were tested offline, not end to end on physical hardware. Use a test NAS with console access. **Do not use the upstream Unraid installer on TrueNAS.**

[Quick Install](#quick-install) · [Verified hardware](#verified-hardware) · [Features](#features) · [TrueNAS changelog](CHANGELOG.md) · [Downloads and feedback](#downloads-and-feedback) · [Credits](#credits)

# Quick Install

**Beta 1: fresh installs only** on a test UGREEN NASync DXP4800 GT running TrueNAS SCALE 25.10.8. Have console access.

[Download the Beta 1 installer bundle](https://github.com/Terror-Byter/ugreen-nas-control-truenas/releases/download/v2026.11.30-beta.1/UGREEN-NAS-Control-TrueNAS-2026.11.30-beta.1.tar.gz). Check the archive SHA-256 against the [release notes](https://github.com/Terror-Byter/ugreen-nas-control-truenas/releases/tag/v2026.11.30-beta.1#download-and-verify) before extracting it into a protected, root-owned directory on the NAS.

In the TrueNAS shell, run this from the extracted directory. Replace `POOL` with an online storage pool and `NAS_HOST` with the NAS hostname or IP.

```sh
sudo sh ./install.sh --manifest-sha256 824aa53803e1d6730fef1a0982999efffac1eacefbc3bd0e5e9ccc1f0ea1edd0 install --pool POOL --host NAS_HOST
```

The installer previews changes before applying them and prompts you to choose a password for **Admin**. Keep the transaction path it prints for rollback.

## Verified hardware

| NAS                          | OS tested                 | Status                                                     |
| ---------------------------- | ------------------------- | ---------------------------------------------------------- |
| UGREEN NASync **DXP4800 GT** | **TrueNAS SCALE 25.10.8** | Core features verified on physical hardware, November 2026 |

This is the only model and TrueNAS release verified for this port. The upstream Unraid compatibility list is not a TrueNAS support list.

## Features

- **Case and sensors:** front, rear and inside views; temperatures for the four SATA bays and installed NVMe drives; fan RPM, CPU and board readings, memory inventory and Ethernet link speeds.
- **Cooling:** independent CPU and case fan curves, presets, measured RPM calibration, temperature inputs and 1-hour/24-hour history. A clean stop returns fan control to firmware.
- **Front-panel LEDs:** per-LED effects and brightness, temperature-based colors and stock-style white status lights at first install. Drive status rules use TrueNAS alerts and ZFS activity rather than Unraid array states.
- **Native startup:** in an orderly reboot test, the saved fan and LED settings took effect before the dashboard container started. The native helpers can run independently of the dashboard.
- **Watchdog:** on the tested GT, the firmware-enabled timer re-armed on a normal reboot and its countdown reloaded on a regular feed. An actual reset after a freeze has not been tested. A clean fan-service stop can disarm the timer; restarting that service alone does not re-arm it.
- **HTTPS web interface:** password setup, remembered browser sessions and optional read-only Guest View. The dashboard is a separate TrueNAS app, not a tile in the TrueNAS dashboard.

### Still to verify

- Reliable SATA standby detection without waking a sleeping drive. The port uses cached TrueNAS temperatures and does not treat a missing reading as standby.
- Physical bay-by-bay validation of Identify, activity flashes and drive warnings; the general LED controls and stock-white startup have been checked.
- Physical front-panel button behavior and recovery after an actual AC outage.
- Home Assistant end to end. MQTT was checked against a test broker, not a live Home Assistant installation.

## Downloads and feedback

- [Download Beta 1 and read the install and rollback instructions](https://github.com/Terror-Byter/ugreen-nas-control-truenas/releases/tag/v2026.11.30-beta.1). The unsigned bundle includes the dashboard image, the native helpers and the terminal installer. Verify both listed checksums before running it.
- [Project site](https://terror-byter.github.io/ugreen-nas-control-truenas/) and [interactive demo](https://terror-byter.github.io/ugreen-nas-control-truenas/demo.html). The demo uses sample data and does not connect to a real NAS.
- **TrueNAS feedback:** report bugs in [this fork’s issue tracker](https://github.com/Terror-Byter/ugreen-nas-control-truenas/issues). The port's Feedback page can preview, copy or download a report. Hardware details are optional and nothing is sent automatically. Please don't file TrueNAS port reports with the original Unraid maintainers.

- [Contribute code or test results](.github/CONTRIBUTING.md). Open PRs against `truenas-port`; report port issues here, not in the upstream Unraid project.

## Source layout

- [`truenas/`](truenas/README.md) contains the port, native services, dashboard, and terminal installer tooling.
- [`backend/`](docs/architecture.md) and [`web/`](web/) contain shared upstream hardware and interface code. The port builds from some templates and styles under `web/plugin/`.
- [`plugin/`](plugin/README.md), `plugins/`, and `ca_profile.xml` are retained upstream build and test references. They are not TrueNAS installers or catalog entries. The [documentation index](docs/README.md) distinguishes port documentation from upstream reference material.

## Credits

**TrueNAS port maintainers:** [Terror-Byter](https://github.com/Terror-Byter), Mike (Sproxsie).

**Original project maintainers:** [Alexander Schubert](https://github.com/alexanderschubert) and [Jens Thomas](https://github.com/j3n57h0m45). Thanks to [miskcoo](https://github.com/miskcoo/ugreen_leds_controller) for LED protocol and bay mapping work, [ivolution](https://github.com/ivolution) for translation and hardware feedback, UGREEN for its published driver sources, and everyone credited by the [original project](https://ugreen-nas-control.github.io/ugreen-nas-control/#credits). See the [upstream third-party notices](https://github.com/ugreen-nas-control/ugreen-nas-control/blob/main/docs/third-party.md) for full attribution.

[Original project](https://github.com/ugreen-nas-control/ugreen-nas-control) · [Upstream Unraid site and demo](https://ugreen-nas-control.github.io/ugreen-nas-control/)

## License

[MIT](LICENSE). This is an independent community project, not affiliated with UGREEN, TrueNAS or Lime Technology.
