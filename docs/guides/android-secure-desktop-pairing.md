# Android secure desktop pairing

Android now requires certificate-validated HTTPS and WSS. Old HTTP QR links are rejected;
legacy engine LAN mode still exists for non-Android clients and must not be exposed.

## Configure an HTTPS gateway

Use an existing trusted reverse proxy, or the example `config/phone-https.Caddyfile`.
Configure the engine with:

```yaml
api:
  bind: "127.0.0.1:7700"
  lan:
    enabled: true
```

Restart and read the token file (default engine data directory `lan-token`) locally.
Set the gateway's BANSAYO_PHONE_HOST to a DNS hostname with a valid system-trusted
certificate and BANSAYO_LAN_TOKEN to that token. Run Caddy with the example config.
DNS must resolve to the gateway on the phone's training network; certificate issuance
and DNS are deployment-specific. Do not open the engine port on the LAN.
Do not use HTTP forwarding or disable certificate validation. Limit ingress to trusted
networks, keep the proxy config/secret private, and do not log authorization headers.

The gateway must forward WebSocket upgrades, require the token, mark forwarded
requests with X-Bansayo-Remote, and block /api/v1/lan/pairing. The engine
does not exempt marked requests from token verification. If LAN authentication is
off, marked requests fail closed.

In Desktop Devices → Phone pairing, enter the HTTPS hostname (and port if not 443),
then show and scan the secure QR. The phone requests explicit confirmation before testing.
The Android token is stored encrypted with Android Keystore and HTTP redirects are blocked.
The existing local desktop engine connection is unchanged.

## Acceptance

- Validate the gateway configuration and trusted certificate on a real phone.
- Confirm the engine is loopback-bound and not remotely reachable.
- Missing/wrong bearer token: 401; remote pairing endpoint: 403.
- HTTPS state and WSS camera ingest work with the correct token.
- Invalid certificates, HTTP QR codes and redirect downgrade fail.
- Reopen Android and verify the encrypted saved connection.
- Rotate the engine token and re-pair when needed.

TODO: Native engine TLS and automatic certificate provisioning/discovery are not implemented.
