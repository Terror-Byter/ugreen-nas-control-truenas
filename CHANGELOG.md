# TrueNAS port changelog

This file records changes in the TrueNAS SCALE port. The [original project’s Unraid changelog](https://github.com/ugreen-nas-control/ugreen-nas-control/blob/main/CHANGELOG.md) is separate. Its version numbers are not versions of this port.

## Experimental Beta 1

[Initial public TrueNAS beta](https://github.com/Terror-Byter/ugreen-nas-control-truenas/releases/tag/v2026.11.30-beta.1). Tested on the **UGREEN NASync DXP4800 GT** running **TrueNAS SCALE 25.10.8**.

- **Dashboard:** Ported the original hardware interface to TrueNAS, including per-bay drive temperatures, NVMe temperatures, fan RPM, and network and memory readings. The dashboard pauses updates when idle and reconnects on return without falsely marking the NAS offline.
- **Cooling and lights:** Added TrueNAS host services for fan profiles, draggable temperature curves, and front-panel LED effects. Fresh installs use stock-style white status lighting and leave cooling under firmware control until the user enables fan control.
- **Startup:** Verified that saved fan and LED settings took effect before the dashboard container started. Native settings can persist independently of the container. The app can preview removal of its host services.
- **Login and feedback:** Added HTTPS login with a user-chosen Admin password, optional browser sign-in persistence, and optional read-only Guest View. Hardware reports are reviewed locally before sharing and go to the port’s issue tracker, not upstream.
- **Installation and recovery:** Added a terminal installer and rollback tooling. Verified native startup and rollback on the supported test NAS; the complete terminal installation flow has been tested offline but has not been verified end to end on hardware.
- **Watchdog:** On the tested GT, verified that a normal reboot armed the firmware-enabled timer and a regular feed reloaded its countdown. Recovery after an actual system freeze has not been tested.
