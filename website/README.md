# TrueNAS project site and interactive demo

Run `bun website/build-demo.ts` from the port checkout. Output goes to `.build/project-site/`. Serve that directory locally to preview the site before publishing its five files to the dedicated `gh-pages` branch. Do not commit generated previews, ZIPs or build output to the source branch.

The demo renders the port’s frontend with synthetic fixtures only. Its iframe sandbox and content security policy block live NAS access. Review network and navigation guards when updating the demo. No telemetry, credentials, device identifiers or private notes belong in the published site.

The DXP4800 GT on TrueNAS SCALE 25.10.8 is the only verified target. The demo is not an install or a compatibility test.
