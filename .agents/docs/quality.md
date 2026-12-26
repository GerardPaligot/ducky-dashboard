# Quality

- Test what a caller can observe: HTTP answers, commands sent to a tool, visible text. Do not test private functions.
- Put each test beside its code as `<name>.test.ts`. Fake the command runner or `read`. Never call a real CLI from a test.
- Run tests with `npm test`, or `npm test -- server/plans.test.ts` for one file. `npm test -- --test-name-pattern=<name> <file>` runs one test. At most 6 files run at once.
- Every test file imports `testing/setup.ts` first. It refuses Git outside a short list. See [Git in the tests](#git-in-the-tests). `npm test` also refuses it in a file that forgets this import. `node --test` cannot, so do not use it.
- Get a temporary folder from `folder(name)` in `testing/folder.ts`, in a test, a fixture or a proof. It goes when the process ends, also after a failure. The next run removes what a killed run left, after a day. Never make one in another way.
- `link` in `server/prepared.fixture.ts` links a project without a refresh. Do not read the page again when nothing changed.
- A proof never waits in real time for a timer of the page. The page has a simulated clock, which also moves by itself. `later(target)` in `proofs/lib/page.mjs` moves it until a notice, a retry or a delay of the demo shows or hides something. Use `page.clock.runFor` to pass a known time. A page that `prove` did not open needs `page.clock.install()` before its first address.
- Import `server/fixture.ts` first when a test needs the followed checkout.
- Fix a bug by first writing a test that fails because of it.
- Validate data where it enters: CLI output, request bodies, stored records. Trust the types after that.
- Show a failure as a failure. An empty list means "nothing found", so never return one after an error.
- Error messages say what the user can do. They never contain command output. The only exception is the sentence that GitHub gives for a merge that it refused.
- Prefer deleting code to adding options. Add an abstraction when a second caller exists.
- Comment only a reason that the code cannot show. Keep it short.

## Git in the tests

A test does not start Git. It uses the repository in memory, which is faster and can fail in every way that Git fails. Only the files of `testing/git.ts` can start the real one. Any other file fails when it does, also when the code hides the error.

**To use the repository in memory**, import `memory` from `server/repositories.fixture.ts`. The services for tests already read it, as `git: memory.git`.

- `Author` in the same file lists what a test can do: `memory.init`, `commit`, `branch`, `addWorktree` and more. To change a file, write it on the disk. The files of a worktree are real.
- `memory.fail("slow", "head")` makes a question fail, until you call what it returns. `Failure` lists the ways: a time limit, no Git installed, an unreadable repository or an exit code. Without a name, all questions fail.
- `memory.asked()` gives the questions since its last call. `memory.onAsk` runs a step before each one, to make it wait for example.

**When it does not know a question**, the test fails and says which one. It never gives an empty answer. Teach it in this order:

1. Put the question in `server/git.ts`, with a name of its own.
2. Answer it in `server/repositories.fixture.ts`. Call `unknown` for a case that you leave out.
3. Check it in `server/git.test.ts`. `both` runs the same steps in memory and with the real Git, and compares the answers. Add the question to `calls`, which compares how it fails. The test fails for a question that has no check.

**A file joins the list** only if it tests Git itself, or if it protects work from being lost. Give the reason in `testing/git.ts` and in the pull request. In such a file, `realAuthor` in `server/real-git.fixture.ts` does the same as `memory` with the real Git, so one fixture can use either. Start Git only in the tests that need it. `prepared` builds a repository once for each file and copies it.
