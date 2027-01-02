# An update

`server/updates.ts` prepares the offered version in the background, so that a click has only the restart left. A preparation is not an update: it restarts nothing, does not touch the database and is never news.

## Where a version is

The place says the state. No other record does.

- `~/.ducky/releases/<commit>` was or is live. Only `activate` in `deploy/release.mjs` adds one, by a rename, just before `previous` and `current` point to their versions. It then removes all but these two.
- `~/.ducky/ready/<commit>` is complete and was never live. There is at most one.
- `~/.ducky/ready/.new-*` is a draft. It gets the name of its commit by a rename, when it is complete. So an interrupted build is never installed, and the next build removes it.

Two SQLite locks, which the system frees if their process dies:

- `release.lock` is for what changes the live version. The page shows a run while it is held.
- `prepare.lock` is for what builds. An update that needs to build holds both until it ends. A preparation holds only this one, so it never looks like an update.

## Where it comes from

The repository is `updates.repository` in `settings.json`, or the one of `package.json`. `release.json` of a version says which repository it came from. Without that, it came from the one of its `package.json`.

When the two differ, the status has `other`, and the offer is the first version from another repository:

- **It is not prepared.** A preparation installs packages and builds, so it already runs the code of that repository. The owner has to confirm it first.
- **It can be older.** Dates of two repositories do not compare, so the latest one that passed is offered. The list of changes is there only when the live commit is in the new repository too.
- **The request names the repository.** The server refuses it if another one is chosen since. A paired device can confirm it, but only the Mac can change the setting, with `follow`.

`follow` reads the repository before it saves it, and stops a preparation. The script gets the repository as an argument, so a change of the setting during an update has no effect on it. `npm run release` refuses such a version until its name is in the command.

## The preparation

1. `services/github/main.ts` reads the commits of `main` and their CI with one `gh` call. `server/updates.ts` offers the latest one that passed and is newer than the live release. The [first version from another repository](#where-it-comes-from) can be older.
2. When the page asks for the status, the server starts `deploy/release.mjs prepare`. It does not when an update runs, the version is ready, it is the [first one from another repository](#where-it-comes-from), the update needs commands on the Mac, GitHub has fewer than [1,500 points](github.md#what-is-left), or this commit already failed, in a preparation or in the last update.
3. The script takes the lowest priority and `prepare.lock`. It removes any other version from `ready`, then does the steps `download`, `install` and `check`. If an update runs, or if the lock is busy for 5 seconds, it ends without work and without an error, and the server asks again later.
4. The page gets `preparing`, then `ready` in the offer. It asks every 5 seconds during a preparation.
5. When a newer version is offered, the server kills the process group of the preparation and starts the new one. The script stops itself, and what it started, after 10 minutes, so that a dead connection does not hold the lock. This also works when the server restarted meanwhile. It counts as a failure.
6. After a failure, the server writes the commit in `prepare-failed`. The script adds a line to `update.log`, except when it was killed. The server does not try this commit again. **Update** does.

## The update

1. The page asks for the offered commit or the previous release. The server refuses any other, and a first version from another repository without its name. It kills a preparation of another version.
2. `server/updates.ts` starts `deploy/release.mjs` as a job of the system, because the script stops the service of Ducky. The job's file stays until the script ends, so a restart of the computer runs it again. Each step of the script can run twice.
3. The script holds `release.lock` and writes its step to `~/.ducky/update.json`. In the step `start`, it waits up to 10 minutes for `prepare.lock`, so it uses a preparation that runs. If the version is then not ready, it does the steps itself.
4. The step `check` is only `npm run build`, because CI checked the commit. For `local`, it is `npm run check`. Without Git in that folder, this runs every test.
5. From the step `restart`, the server refuses new requests. The script waits until `sending` in `/api/update` is 0, moves the version to `releases`, then restarts the service.
6. The script waits 3 minutes for the page and the snapshot of the new version. When the first process of the service is gone, it waits only a quarter of that. Then the previous release returns. If the update raised `user_version`, that one cannot read the database, so it starts at once on the copy from before the update. Otherwise it uses the copy only when it does not start on the database.
7. `restore` in `server/storage/backups.ts` first compares the copy with the database that it replaces, in `server/storage/starts.ts`. See the [workflows](workflows.md) and the [plans](plans.md). If the release does not start on the copy either, the first database comes back with `tried`. It then takes only the records of what the attempt asked for.
8. During the step `restart`, `server/observe.ts` saves and sends no news, because the version may not stay. After an update that went back, `wentBack` in `update.json` makes it send one message to every device. It also speaks for the workflows that the restore stopped.

## The two services

`local.ducky.server` is the service, and `local.ducky.dashboard` is the page. Only the owner sets up the first one: `writeDashboard` in `deploy/services.mjs` copies what the second one needs from its variables, at each start of a version.

- **A version has a dashboard if it has `dist/command/dashboard.mjs`.** `scripts/pack-dashboard.mjs` makes it after the build of the page.
- `release.mjs` stops the dashboard first and starts it last. An update works only when the page and the overview answer. Otherwise both go back. A version without a dashboard gets its old service alone, and the file of the other one goes.
- **The first update.** The script of a version from before knows one service. So the service starts the dashboard itself, as a child, which ends with it and gives the port back. Once `update.json` says `done` and the script let its lock go, `server/dashboard-service.ts` stops the child, then installs and starts the real one. After a failure, the child comes back, the log has one line, and the next start tries again. `npm start` uses the same child.
- That script asks `GET /api/snapshot` on the port of the page, without what each browser sends. `before/requests.ts` then says only that the service answers.
- **A page that stayed open.** It says its entry script in `X-Ducky-Page`. When that is not the one of the installed page, the dashboard passes nothing and answers 409 with "Ducky was updated. Load this page again." Only the read of the update works for every page, so an open page still loads itself again.

## The tunnel

The tunnel of the paired devices ends at `devices.sock`, beside the sockets of the service. If that path has `${`, which SSH replaces, it is in a short folder in `/tmp`, as for a path that is too long. A version from before this socket opens a port instead. `deploy/tunnel.mjs` has all that knows the tunnel.

- **A version has the socket if it has `command/dashboard/devices.ts`.** So this file must not move.
- **When it follows.** `change` in `release.mjs` calls `followTunnel` once the version answers, before the step `done`. This is also true for a return. A version that fails never moves it. If the tunnel cannot change, it stays stopped, because another account could open its old port and get the cookies of the devices. The update still counts, and `message` in `update.json` says what to do.
- **The first update.** The script of a version from before does not know the socket. So `server/tunnel-service.ts` calls `followTunnel` at each start of the service, once that script is done. `server/after-update.ts` waits for it, also for the dashboard. With a tunnel that is right, this only reads a file.
- **One that somebody else wrote stays**, also one of Ducky that the owner edited. `followTunnel` compares all its arguments with those that Ducky writes, and gives the value for the option `-R`. Setup does not start one that ends at what the version does not open.
- **Without a service for it**, the owner can have their own. `~/.ducky/tunnel-end` has the end that `followTunnel` last saw, so the sentence comes once for each change, and not after a restart.
- **An installed service keeps its old variable for the port**, because only a return to an older version reads it.
- On Linux, its service has `whole`, because its first process is a shell and not SSH.

## The plans after a return

An older release does not know what a newer one started or left open in a plan. So each return changes the current database while Ducky is stopped. `server/storage/starts-return.ts` has all of it, and `activate` in `deploy/release.mjs` only calls it.

1. `pauseForReturn` turns the planned starts off, with a reason, when a plan runs. It reads only the state in the record, so a record of a later release cannot make it fail. A pause that is there already stays. It runs in a rollback and after an update that failed.
2. `fitOnePlan` runs only in a rollback to a release that does not have this file, because that one knows one plan for each project. It changes only a project that this release cannot read as it is: one with several approved plans, with several that are proposed or refused, or with a wait in `afterPlans`. There it removes the proposals, puts the plans that run first, and stops each step that waited for another plan, with a reason.
3. If the pause fails, the copy from before the update is used when it is new, because a restore that cannot compare pauses by itself. Without one, the message says to check the planned starts.
4. `restart` and `restore` are no return, and do not pause.

**Known limit.** The script of the live release does the work. So when the first update to the release with this file fails, the script of the one before returns, without a pause. The new release started nothing until then, because the server holds every start during the step `restart`.

## A failure

- `during` in `update.json` has the step that failed, and the page names it. The server gives it when the system did not start the job, or when the script died before the end. The script writes it otherwise.
- `update.json` has no step for the preparation. After a return, an older version reads this file and would refuse a step that it does not know. It ignores `during`.
- `~/.ducky/update.log` gets one line for each failure: the step, the last 20 lines of its output, the names of the tests that failed, the time waited and the last request. For the restart, the output is what `server.log` got since that start. Only this file has the output, because it can contain private names. No update erases it.
- The whole output of the job is in `update-output.log`, which the next update from the page replaces.

## The services

`deploy/service.mjs` is the layer over the system: `launchd.mjs` on a Mac, `systemd.mjs` on Linux. Both have the same operations, in `service.d.mts`: write, read, start, stop, state and forget. They take any label and program. Nothing else starts `launchctl`, `plutil`, `systemctl` or `loginctl`.

- **On Linux, a service stops only its first process** (`KillMode=process`), so the agents that it started go on. That process is therefore the server itself, and not the command of tsx. The job of an update ends with all that it started.
- **`forget` also removes the start with the computer.** On Linux, a file that is only deleted leaves its link in `default.target.wants`, and systemd still knows the unit.
- **systemd reads a file only at `daemon-reload`**, which `start` does each time.
- **The words.** The code says "this Mac". `shared/words.ts` has the words for another computer. `server/says.ts` changes them when the service on Linux loads the code, and `vite.config.ts` when `release.mjs` builds the page with `DUCKY_WORDS=computer`. The texts of `release.mjs` go through `worded` and `tell`. What the owner wrote never changes. For a new text about a Mac, add a line to `said`.

`deploy/services.mjs` has the names and the variables of the services of Ducky. `npm run setup` installs or repairs the server, and `npm run remote:setup` prepares the tunnel too, only on a Mac.

**`deploy/mac-services.mjs` never changes, and nothing runs it.** Every version compares the ID of this file on GitHub with the one in `~/.ducky/services`, or with the one of its own release. When they differ, the page refuses the update and gives commands. So a change of one character would stop the update of every installation. It stays as a marker, also on Linux, and setup records its ID. #213 has to decide what replaces it.

1. `deploy/setup.mjs` imports only what Node has and files that do the same: `basics.mjs`, `port.mjs`, the layer, and `find.mjs` and `places.mjs` of `services/orca/`. This is because it runs before `npm ci` and on an old Node. It names everything that is missing, then loads `setup-run.mjs`.
2. `setup-run.mjs` writes the file of the service, then runs `release.mjs`: `latest` without a current version, or else `restart`. These commands take `release.lock`, so setup only checks it before. `quiet` asks the socket of the server that runs, from the `DUCKY_DB` that launchd or `/proc` says, because the file can already have another one. For a version without a dashboard, it asks the port in the same way (`runningPort`). The port check skips only that port.
3. A failure depends on what was there before. Without a current version, setup stops the service, removes the link `current` and puts the old file back, or removes the new one. With a version and a file, the old file returns and `restart` runs. With a version and no file, such as after a removal, it stops the service and removes the file. When a launch did not finish, `release.mjs` ends with `stillSending`: nothing stopped, so only the old file returns.
4. After a start that worked, setup starts [the tunnel](#the-tunnel) again. `release.mjs` already moved it.
5. `stop` always comes before the file goes, and the dashboard stops before the service. The system keeps a service whose file is gone, starts it again and again, and holds its port.
6. `current` without `previous` and without the record `services` is a first installation that was interrupted. Setup forgets it and installs the latest version.

`restart` and `stop` of `release.mjs` are only for setup. `stop` works without a file and without a version.
