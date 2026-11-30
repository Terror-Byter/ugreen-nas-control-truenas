# Private distribution service

`prepare.py` prepares an NGINX deployment from an independently verified signed bundle. It does not publish, start services, create an account or change the NAS control application. The NGINX image is pinned by digest; verify and deliberately update that pin when maintaining this service.

Provide a new absolute output directory, independent signing trust, a private URL-safe bearer token file (32–256 characters), and a valid TLS certificate/key matching the private IPv4 address. Keep inputs outside the source checkout. The generated directory contains a private credential mount, a separate read-only published copy, resolved Compose JSON and a non-secret receipt. Only declared release asset paths are served. Directory listings, arbitrary files and methods other than GET/HEAD are refused; authentication applies to GET and HEAD. Tokens are case-sensitive and never placed in Compose or log configuration. Access logging is disabled. The root master reads TLS credentials; worker processes serve read-only content. Only SETUID/SETGID/CHOWN capabilities are granted, with a read-only container root and a bounded RAM temporary directory.

```sh
sudo python3 /TRUSTED/truenas/distribution/prepare.py \
  --bundle /VERIFIED/signed-release --output /mnt/services/ugreen-distribution/service \
  --trust /TRUSTED/allowed_signers --identity publisher \
  --token-file /PRIVATE/download.token --certificate /PRIVATE/tls.crt --key /PRIVATE/tls.key \
  --address 100.64.0.10 --port 38444
```

Inspect `receipt.json` and `compose.json`. Import the resolved Compose object into a dedicated TrueNAS Custom App, or run it with Docker Compose. Bind only the chosen private address. The deployment binds the exact supplied host address rather than wildcard LAN/public interfaces. Tailscale access still depends on the tailnet's access-control policy; bearer authentication and HTTPS remain required.

Test missing/wrong-token GET and HEAD, successful authenticated manifest retrieval, signed client fetching, restart/recreation and the original NAS application's health before relying on the service. On a new client, provision the public TLS certificate/CA and signing allowed-signers file independently over a trusted channel, and store the bearer token in a private file. Do not paste tokens into commands, issue trackers or logs. Download authentication does not establish publisher signing identity.

## Operations

- **Release replacement:** prepare a new service directory from the next signed bundle, inspect its receipt, update the dedicated app's mounts to that directory and verify the new URL with the signed client. Preserve the preceding directory and Compose object until rollback is no longer needed. Do not edit signed assets in place. The serving copy is separate from staged distributions, so distribution cleanup does not remove the active download source.
- **Token rotation/revocation:** generate a new URL-safe random token into a protected file. Prepare a replacement service directory with the same verified bundle and TLS files, switch the app to it, and provision the new client token independently. Verify that the old token now returns 401. Delete old token files after any explicit rollback window. Never infer token expiry from release-manifest expiry: this static bearer mechanism requires explicit rotation/revocation.
- **TLS renewal:** replace the certificate/key through a new prepared directory and app update. Re-provision client trust if using a self-signed certificate. Inspect expiry with `openssl x509 -in /PRIVATE/tls.crt -noout -enddate`; renew before expiry. Keep private keys out of release archives and evidence.
- **Restart/boot:** the Custom App owns its lifecycle and uses `unless-stopped`. The host bind address must exist when Docker creates the listener. Check recovery after reboot; Tailscale startup ordering is an explicit validation item.
- **Retirement:** stop/delete only the dedicated distribution app. Retain its receipts and any required rollback files; remove its private credentials explicitly. Never delete the native-control data tree or signing trust as part of retiring this host.

The deployment is private hosting infrastructure. Serving a testing-channel bundle signed by the local validation key does not make it an official stable release. Stable source review, publisher key custody/announcement and long-term hosting/retention remain release decisions.

Configuration follows the official [NGINX HTTPS guidance](https://nginx.org/en/docs/http/configuring_https_servers.html) and [container bind-mount guidance](https://docs.nginx.com/nginx/admin-guide/installing-nginx/installing-nginx-docker/).
