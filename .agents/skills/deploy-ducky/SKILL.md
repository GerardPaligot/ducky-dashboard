---
name: deploy-ducky
description: Publish Ducky to other devices through the VPS, update or roll back that access, or fix the tunnel, gateway or offline page.
---

# Deploy Ducky

**State: deployed on 2026-12-23.** Update this line after a deployment. Deploy only when the owner asks in this conversation.

Ducky is not hosted on the VPS. It stays on the Mac, beside the agents and credentials. The VPS only forwards requests:

`device → edge → relay → gateway (172.17.0.1:4181) → SSH tunnel (127.0.0.1:4180) → Mac`

| What                     | Source                                      | Goes to                       |
| ------------------------ | ------------------------------------------- | ----------------------------- |
| Page and server          | `main` on GitHub, `npm run release`         | the Mac, `~/.ducky/releases`  |
| Services                 | `deploy/mac-services.mjs`                   | the Mac                       |
| Gateway and offline page | `deploy/gateway/`, listed in `vps-app.json` | VPS, `~/apps/ducky`           |
| Route and portal tile    | `ops/private-apps/` in the `vps` repository | VPS, relay and edge           |
| Tunnel key line          | printed by `npm run remote:setup`           | VPS, `~/.ssh/authorized_keys` |

The gateway releases itself with the `vps:app-release` skill. The archive holds only `vps-app.json` and `deploy/gateway/`. Never copy the app, `.env`, `~/.ducky` or any Asana, GitHub or Google credential to the VPS.

## Before you start

1. Read the site rules in `~/Documents/workspace/vps`: `AGENTS.md`, `VPS.md` and the `hermes-vps` skill. They override this skill.
2. Use `vps:vps-operations` to check the host and `vps:private-app-deployment` for backups, staging and rollback. If they are missing, see the README of `~/Documents/workspace/vps-plugin`.
3. Confirm that the relay still calls from `172.21.0.3`, the only address the gateway accepts, and that ports 4180 and 4181 are free.
4. Keep the Mac awake until the end.

## Deploy

1. On the Mac, run `npm run check -- all`, then `npm run remote:setup -- https://ducky.gerard.paligot.com hermes@vps-0bf2916c.vps.ovh.net`. It creates a key and two services, starts nothing and prints the next commands.
2. On the VPS, back up `~/.ssh/authorized_keys` and append the printed line. Keep your session open and confirm that a new normal login works.
3. Release the gateway with `vps:app-release`. The VPS firewall drops port 4181 by default, so the owner must run this once, with `sudo`: `sudo ufw allow from 172.21.0.3 to 172.17.0.1 port 4181 proto tcp`.
4. On the Mac, stop the running copy. Run `npm run release`, which starts the server, then the printed `launchctl bootstrap` command for the tunnel. macOS may ask to let `node` read Documents. If `~/.ducky/server.log` shows `Operation not permitted`, the owner must allow it in System Settings.
5. On the VPS, `ss -ltn` must show `127.0.0.1:4180` and `172.17.0.1:4181`, and neither port on a public address.
6. From the relay, `docker exec isaac-private-obsidian-relay wget -qO- http://172.17.0.1:4181/` returns the page. A timeout means the firewall rule is missing. From the host, `curl` to the same address returns 403.
7. In the `vps` checkout, run `python3 generate.py --check` and `python3 -m unittest` in `ops/private-apps`. Apply the relay, then the edge, then the portal assets.
8. Create the private DNS record with `ops/unifi_dns_record.py`. It is a dry run by default. If it says `Un site unique est requis`, UniFi may have refused the saved API key. The owner then adds the A record in the UniFi console, with the address and TTL from `ops/private-apps/dns-records.json`.
9. Run `python3 ops/private-apps/verify-portal.py --app ducky`. Its `root` case fails with 503 while the Mac sleeps.
10. The owner pairs each device: **Devices**, then **Pair a device**.

## Update

For the page and the server, merge to `main` and wait for its CI. The owner then chooses **Update** in **Updates**, or runs `npm run release` on the Mac. It takes the latest commit that passed. The Mac trusts that CI, so it only builds the commit, or uses the one that Ducky prepared. It then restarts Ducky, and returns to the previous release if the new one does not answer within 3 minutes, or sooner if its process stops. `~/.ducky/update.log` keeps each failure, with its step, the end of its output and the request that did not answer. `npm run release -- local` runs every check, then installs the current local commit, for an emergency. After a change in `deploy/`, run `npm test -- deploy/release.test.ts` on a Mac, because CI skips it. `npm run release -- rollback` returns to the previous release later. If `deploy/mac-services.mjs` changed, the page and `npm run release` give the commands to run instead. `remote:setup` records its version in `~/.ducky/services`, and an update needs the same one. `npm run release -- restore` lists the copies of the database. Restore one only when the owner asks. Neither touches the VPS. If `deploy/gateway/` changed, commit and release it with `vps:app-release`. `vps-app rollback ducky` returns to the previous gateway.

## Roll back

Restore the edge, then the relay, and remove the DNS record. Run `docker compose -p ducky-gateway down`. The owner removes the firewall rule with `sudo ufw delete allow from 172.21.0.3 to 172.17.0.1 port 4181 proto tcp`. Remove the `ducky-tunnel` line from `~/.ssh/authorized_keys`. On the Mac, run the two printed `launchctl bootout` commands, then `npm start`. `npm start` uses the workspace, not the live release.
