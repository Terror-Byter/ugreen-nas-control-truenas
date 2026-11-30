# UGREEN NAS Control for TrueNAS: 2026.11.30 beta 1

Unsigned experimental release. **Fresh install only**, on the UGREEN NASync DXP4800 GT (x86-64) with TrueNAS SCALE 25.10.8 and a mounted, ONLINE ZFS pool. Not a TrueNAS Apps catalog package; do not use the Unraid installer. Do not use on a production NAS or expose the dashboard to the internet. Have console access and a maintenance window. This installs native host startup services and may briefly interrupt TrueNAS management. It refuses a detected existing install.

Source commit: https://github.com/Terror-Byter/ugreen-nas-control-truenas/tree/a80a99b63d746ebccb7b807bd678d411907a7f19

## Install

1. Obtain the outer archive SHA-256 from the GitHub release notes independently of the downloaded archive. Compare it with `sha256sum UGREEN-NAS-Control-TrueNAS-2026.11.30-beta.1.tar.gz` **before unpacking or running anything as root**. Checksums are not a publisher signature.
2. Extract the verified archive into a protected root-owned directory on the NAS (for example, a dedicated directory under `/root`). The bundle, its files, and every ancestor must be root-owned, with no symlinks or group/other writes. Do not use `/tmp`. Check `sha256sum -c SHA256SUMS` from inside the extracted directory.
3. Compare `sha256sum INSTALL-MANIFEST.json` with the separate manifest digest in the GitHub release notes. From inside the extracted directory, run for your own existing pool and NAS DNS name or IP:

   `sudo sh ./install.sh --manifest-sha256 MANIFEST_SHA256 install --pool POOL --host NAS_HOST`

4. Review the staging summary before typing `PREPARE`. Choose the password for `Admin` in the private terminal prompt. Check the proposed changes before typing `INSTALL`. Open the HTTPS portal from TrueNAS Apps, and compare the displayed certificate fingerprint before trusting it. The default HTTPS port is 38443. If you stop before activation, `--resume` is only for the same bundle, pool, host and port; do not use it after a failed apply without first checking status and the transaction.

## Status and rollback

Keep the absolute transaction path printed by Apply. From the verified bundle directory:

```sh
sudo sh ./install.sh --manifest-sha256 MANIFEST_SHA256 status --native-root /mnt/POOL/UGREEN-NAS-Control/native
sudo sh ./install.sh --manifest-sha256 MANIFEST_SHA256 rollback --native-root /mnt/POOL/UGREEN-NAS-Control/native /absolute/path/to/TRANSACTION.json
```

Review the rollback plan before typing `ROLLBACK`. Rollback removes only app/startup entries created by that transaction and preserves settings and rollback data. Do not delete those files while troubleshooting.

## What to test

Check HTTPS/Admin login, per-bay temperatures, both fan RPM readings, and stock-white power and drive/LAN status lighting. Optional: try an LED effect and return to stock. Check both fans and pool health before and after any planned reboot. Don't force hangs, disk failures, overtemperature, an emergency power-button hold or an AC loss. The whole guided first-install flow was tested offline, not end to end on physical hardware. Stock-white LEDs, native reboot persistence, and watchdog countdown reload were separately observed on the verified model. Freeze recovery and other models aren't verified.

Report expected and actual behavior, the model, OS and beta version, install/rollback stage, and redacted diagnostics in https://github.com/Terror-Byter/ugreen-nas-control-truenas/issues/new/choose . Never include passwords, private keys, hostnames, IP addresses, or serial numbers. Open pull requests against `truenas-port`; contributor instructions are in the repository.
