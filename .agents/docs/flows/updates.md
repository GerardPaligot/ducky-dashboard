# An update

1. `server/sources/main.ts` reads the commits of `main` and their CI with one `gh` call. `server/updates.ts` offers the latest one that passed and is newer than the live release.
2. The page asks for that commit or the previous release. The server refuses any other.
3. `server/updates.ts` starts `deploy/release.mjs` as its own macOS job, because the script stops the service of Ducky. The job's file stays in `LaunchAgents` until the script ends, so a restart of the Mac runs it again. Each step of the script can run twice.
4. The script writes its step to `~/.ducky/update.json` and holds a SQLite lock, which macOS frees if the script dies.
5. From the step `restart`, the server refuses new requests. The script waits until `sending` in `/api/update` is 0, then restarts the service.
6. The script waits 3 minutes for the page and the snapshot of the new version. When the first process of the service is gone, it waits only a quarter of that. Then the previous release returns. If the update raised `user_version`, that one cannot read the database, so it starts at once on the copy from before the update. Otherwise it uses the copy only when it does not start on the database.
7. `restore` in `server/storage/backups.ts` first compares the copy with the database that it replaces, in `server/storage/starts.ts`. See the [workflows](workflows.md) and the [plans](plans.md). If the release does not start on the copy either, the first database comes back with `tried`. It then takes only the records of what the attempt asked for.
8. `~/.ducky/update.log` gets one line for each failure, with the time waited and the last request. The output of the job is in `update-output.log`, which the next update replaces.
9. During the step `restart`, `server/observe.ts` saves and sends no news, because the version may not stay. After an update that went back, `wentBack` in `update.json` makes it send one message to every device. It also speaks for the workflows that the restore stopped.
