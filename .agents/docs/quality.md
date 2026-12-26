# Quality

- Test what a caller can observe: HTTP answers, commands sent to a tool, visible text. Do not test private functions.
- Put each test beside its code as `<name>.test.ts`. Fake the command runner or `read`. Never call a real CLI from a test.
- Run tests with `npm test`, or `npm test -- server/plans.test.ts` for one file. `scripts/test.mjs` uses the real Git, runs at most 6 files at once and removes every folder that the tests made. `node --test` does none of this.
- Keep real Git in a test about a repository, but start it little. `prepared` in `server/prepared.fixture.ts` builds a repository once for each file and copies it. `link` links a project without a refresh. Do not read the page again when nothing changed.
- A test may reuse an answer of Git when it needs the real repository, but not each process. Import `server/git.fixture.ts` before every other file of the server, as `server/workflows.fixture.ts` does. Ducky then asks each question about the repository once, until another Git command runs. A test that changes a repository without Git calls `forget`. Do not use it where the questions are what you test, as in `server/cleanup.test.ts`.
- A full `npm test` fails when it starts more Git processes than `gitLimit` in `scripts/test.mjs`. First look at the files that it names, and start fewer. If the new tests need them, set the limit 10% above the new count, in the same commit as the tests.
- A proof never waits in real time for a timer of the page. The page has a simulated clock, which also moves by itself. `later(target)` in `proofs/lib/page.mjs` moves it until a notice, a retry or a delay of the demo shows or hides something. Use `page.clock.runFor` to pass a known time. A page that `prove` did not open needs `page.clock.install()` before its first address.
- Import `server/fixture.ts` first when a test needs the followed checkout.
- Fix a bug by first writing a test that fails because of it.
- Validate data where it enters: CLI output, request bodies, stored records. Trust the types after that.
- Show a failure as a failure. An empty list means "nothing found", so never return one after an error.
- Error messages say what the user can do. They never contain command output. The only exception is the sentence that GitHub gives for a merge that it refused.
- Prefer deleting code to adding options. Add an abstraction when a second caller exists.
- Comment only a reason that the code cannot show. Keep it short.
