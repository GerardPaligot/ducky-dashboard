---
name: verify-ducky
description: Run, test and visually check Ducky. Use before calling any code change done, or to start or restart the app.
---

# Verify Ducky

1. Run `npm run check`. It covers formatting, the lengths of the files, types, the build, private values, every quick test and the other tests close to your change, and prints only failures. CI runs the others after the push. [What to run, and when](../../docs/quality.md#what-to-run-and-when) says how to wait for it, and when to run everything here. While iterating, run one file: `npm test -- server/sources/sources.test.ts`. `npm run quick` runs every test that only gives data to a function, in less than 10 seconds. See [Quick tests and service tests](../../docs/quality.md#quick-tests-and-service-tests). If a run refuses a file because it started Git, use the repository in memory. Do not add the file to the list to make it pass. See [Git in the tests](../../docs/quality.md#git-in-the-tests).
2. After a change in `browser/`, or in `shared/` code the page uses, run `npm run proof`. It builds the page, runs the [proofs](../../docs/quality.md#proofs) that the change concerns, and says why for each one. To choose them yourself, run `npm run build`, then `npm run proof -- plans tasks`. A proof drives the demo in Chrome with its own server and synthetic data. CI runs all of them. Each proof saves its screenshots in `proofs/output/<name>/`. Open only the ones your change affects.
3. After a change to a command or parser in `services/`, `server/orchestrators/` or `server/sources/`, check real output too. Start a second server on a scratch database, then read it with GET only:

   ```sh
   DUCKY_PORT=4199 DUCKY_DB=$(mktemp -d)/test.sqlite npm start
   curl -s -H 'Sec-Fetch-Site: same-origin' http://127.0.0.1:4199/api/page/overview | jq '{errors, agents: (.agents | length), tasks: (.tasks | length), prs: (.prs | length)}'
   ```

   `npm start` opens the service and its dashboard. Stop it with Ctrl+C, and both end.

   A scratch database uses the public `asana-cli`, with the token of the shell. To check with the launcher of the owner, write `{"services":{"asana":{"launcher":{"command":"<its whole path>","skill":"<its skill>"}}}}` in a `settings.json` beside the scratch database before the start.

   Print counts and `errors`, not the snapshot. It is large and holds work data. Stop the server when done.

## The owner's running copy

It listens on port 4179 and runs the commit that `~/.ducky/current` links to, so your edits and builds do not reach it. Only if the owner asks, run `npm run release`, which installs the latest commit of `main` that passed its CI. `npm run release -- local` installs the current local commit. `npm run release -- rollback` returns to the previous release.
