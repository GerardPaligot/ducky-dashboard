# An update

1. `server/sources/main.ts` reads the commits of `main` and their CI with one `gh` call. `server/updates.ts` offers the latest one that passed and is newer than the live release.
2. The page asks for that commit or the previous release. The server refuses any other.
3. `server/updates.ts` starts `deploy/release.mjs` as its own macOS job, because the script stops the service of Ducky. The job's file stays in `LaunchAgents` until the script ends, so a restart of the Mac runs it again. Each step of the script can run twice.
4. The script writes its step to `~/.ducky/update.json` and holds a SQLite lock, which macOS frees if the script dies.
5. From the step `restart`, the server refuses new requests. The script waits until `sending` in `/api/update` is 0, then restarts the service.
