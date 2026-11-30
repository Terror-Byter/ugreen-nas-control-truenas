# Contributing to the TrueNAS port

Report TrueNAS-specific bugs, hardware observations and ideas in this repository's [issue tracker](https://github.com/Terror-Byter/ugreen-nas-control-truenas/issues). For code changes, open a pull request against this fork's `truenas-port` branch. Follow the [code of conduct](CODE_OF_CONDUCT.md).

**Testing does not require writing code.** Try the [experimental beta](https://github.com/Terror-Byter/ugreen-nas-control-truenas/releases/tag/v2026.11.30-beta.1) only on a compatible test NAS, or use the [sample-data demo](https://terror-byter.github.io/ugreen-nas-control-truenas/demo.html). For an install report, include the beta version, install or rollback step, and what you saw versus what you expected. Do not force faults just to produce test results.

Use `just setup` and `just truenas-check` for the offline port checks. See the [TrueNAS development guide](../truenas/README.md) for additional tests. State the NAS model, TrueNAS version and whether your change was tested on hardware or with fixtures. Never post passwords, private keys, identifying device data, or unreviewed logs.

For the original Unraid plugin and upstream contributions, see [the original project](https://github.com/ugreen-nas-control/ugreen-nas-control).
