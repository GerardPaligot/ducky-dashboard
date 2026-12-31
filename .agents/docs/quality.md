# Quality

- Test what a caller can observe: HTTP answers, commands sent to a tool, visible text. Do not test private functions.
- Before you add a test, a helper, a hook or a table, search for one that already does the same, also in the proofs and on the other side of `browser/` and `server/`. Extend or share that one. Do not test again what another test proves.
- Put each test beside its code as `<name>.test.ts`. Fake the command runner or `read`. Never call a real CLI from a test.
- Run one test file with `npm test -- server/plans.test.ts`. `npm test -- --test-name-pattern=<name> <file>` runs one test. At most 6 files run at once.
- Every test file imports `testing/setup.ts` first. It refuses Git outside a short list. See [Git in the tests](#git-in-the-tests). `npm test` also refuses it in a file that forgets this import. `node --test` cannot, so do not use it.
- On a Mac, `npm test` runs in a sandbox (`testing/live.ts`), because the owner's Ducky runs there too. macOS then refuses the real `launchctl`, a write to `~/.ducky` or `LaunchAgents`, ports 4179 and 4180, and a signal to a process that is not from the tests. Without this sandbox, a test file does not start. Never go around it, also in a script of your own that runs `deploy/release.mjs`.
- On Linux, `testing/setup.ts` puts a false `systemctl` and `loginctl` first in the PATH. A test file that starts one fails, also when the code hides the error, because the computer can have services of the owner. A test of the services uses `pretendLinux` in `deploy/linux.fixture.ts`, which has its own ones and its own home.
- Get a temporary folder from `folder(name)` in `testing/folder.ts`, in a test, a fixture or a proof. It goes when the process ends, also after a failure. The next run removes what a killed run left, after a day. Never make one in another way.
- `link` in `server/prepared.fixture.ts` links a project without a refresh. Do not read the page again when nothing changed.
- A proof never waits in real time for a timer of the page. The page has a simulated clock, which also moves by itself. `later(target)` in `proofs/lib/page.mjs` moves it until a notice, a retry or a delay of the demo shows or hides something. Use `page.clock.runFor` to pass a known time. A page that `prove` did not open needs `page.clock.install()` before its first address.
- A proof never calls the page, such as with `page.evaluate`, from the answer to a request, because the page can reload at that moment and the call then fails at random.
- Test a rule that is true for every service of a role in `services/roles.test.ts`, not in the test of one service. Each folder has its data in `cases.fixture.ts`. To prove that a feature needs no service by name, use `services/sample.fixture.ts`, and import it just after `testing/setup.ts`.
- Test what can run on [another computer](flows/computers.md#tests) also with the pretend one of `server/computers/pretend.fixture.ts`. Never use SSH in a test.
- `server/fixture.ts` has a checkout for the tests that need one. It is a normal project.
- Fix a bug by first writing a test that fails because of it.
- Validate data where it enters: CLI output, request bodies, stored records. Trust the types after that.
- Show a failure as a failure. An empty list means "nothing found", so never return one after an error.
- Error messages say what the user can do. They never contain command output. There are two exceptions: the sentence that GitHub gives for a merge that it refused, and the short reason that Git gives for a refused push of an early task (`reasonOf` in `server/early-stacks.ts`).
- When you change a behaviour, or rename or remove a file or a function, search for its old name and its old rule in `docs/guide.md`, `.agents/docs/` and `.agents/skills/`. In the same pull request, correct every sentence that is no longer true.
- Prefer deleting code to adding options. Add an abstraction when a second caller exists.
- Comment only a reason that the code cannot show. Keep it short.

## What to run, and when

CI runs every test, every proof, the types, the build, the format, the lengths and the check for private values on each pull request. It skips the tests that need macOS, such as those in `deploy/setup.test.ts`, `deploy/install.test.ts`, `deploy/release.test.ts`, `deploy/release-repository.test.ts` and `deploy/remote.test.ts`, and a release does not run them either. So run these files on a Mac after a change in `deploy/`. The tests of Linux, such as `deploy/setup-linux.test.ts`, run in CI with a pretend systemd. On the Mac, run only what is close to your change.

1. **While you work**, run the files that you name: `npm test -- <file>`. After a visible change, run `npm run build`, then its proofs, such as `npm run proof -- plans tasks`. A named proof uses the last build.
2. **Before a push**, take out each condition that you added, one at a time, and run the tests and proofs close to it. If they all still pass, add the case that fails without it, then put the condition back. At the end, run `npm run check`. It runs the format, the lengths, the types, the build, [the check for private values](#nothing-personal-in-the-project), the test files that changed, those beside the changed code and those that use a changed script or fixture. It runs every test only for the files of [the short check](#the-short-check). It can miss a failure. CI then finds it.
3. **After a push to a pull request**, wait for the result of CI before you end your turn. A commit that arrives during a review stops a workflow of Ducky.

   ```sh
   npm run ci -- <number of the pull request>
   ```

   This command always ends by itself, after about 20 minutes at most. If your tool stops a command earlier than that, run it in the background. It prints the link of the run and one sentence. Never say that CI is running without that link.
   - **It passed** (exit code 0). Continue.
   - **It failed** (1). Go to step 4.
   - **It did not run because of conflicts** (2). Do not run everything on the Mac, because the fix of the conflicts runs the checks again. Do not solve the conflicts without a permission to do so. Finish what is left, such as the answers to the comments. Then end your turn, and say that CI did not run because of the conflicts.
   - **It did not run, or gave no result** (2). Go to step 5.

   Conflicts that come while CI runs change nothing: the command still waits for the result.

4. **If CI fails**, read the log and run only what failed. If that passes on the Mac or the cause is not clear, run everything: `npm run check -- all` and `npm run proof`. Fix the cause, run the short check, push and wait again. After two pushes that did not make CI pass, stop and say what fails.
5. **If CI cannot run**, or gives no result, run everything on the Mac and say so. This happens when GitHub does not answer. It is not for a pull request with conflicts: see step 3.

Push again only if you already have the permission to push to this branch. If you have no permission to push, end with the short check and say that CI did not run.

**A reviewer** does not run everything again. Read the result of CI, and run only what you need to prove a finding.

### The answers of a final check

A test cannot say if a real agent follows the rules for a question. After a change of `shared/asking.ts`, of the prompt in `shared/final.ts`, of `talkMessage` in `shared/talks.ts` or of `howToAnswer` in `server/verdicts.ts`, run `node evals/final-check.mjs` by hand, and give the result in the pull request. It takes about three minutes. It starts one `claude` for each case of `evals/cases.mjs` and uses a subscription, so CI does not run it.

- Each case is invented work in a temporary folder, with the reports of its team and the answers that fit the rules. It reaches neither Ducky nor GitHub.
- A case also fails if its agent runs something of the project. `evals/commands.mjs` reads each command of the agent.
- At most two of ten can ask you without a reason of the list. For another wrong answer, first read its reason: the case itself can have a mistake that an agent has to fix.

After a change of `askEarly` in `shared/asking.ts`, or of `lookMethod` in `shared/blocked.ts`, run `node evals/questions.mjs` too. It gives a real agent invented tasks with an unclear point, says which ones it asked about before it changed a file, and lets the Chief of Staff answer. It takes about a minute. It uses a subscription too, so CI does not run it.

After a change of `shared/ideas.ts` or of `chatRules` in `shared/chat.ts`, run `node evals/ideas.mjs`, and give its questions and its tasks in the pull request. It gives a real Assistant invented ideas and answers as an owner who takes each recommendation. It takes a few minutes and uses a subscription, so CI does not run it. `askEarly` takes `howToList` from the same file, so a change of that sentence needs `node evals/questions.mjs` too. Its checks find only a part of the mistakes, so read the answers.

After a change of `architectureMethod` in `shared/architecture.ts`, or of `partRules` in `shared/parts.ts`, run `node evals/review-parts.mjs`. It compares the review of the Architect with the three bots that it replaces: the Architect of before, the Simplifier and the Documenter. They read six small invented changes with known problems, so it starts 24 agents. It uses much of a subscription, so ask the owner first, and CI does not run it. Each finished agent leaves a file in `~/.cache/ducky-evals/review-parts/`. The same command goes on after a stop, and does not ask an agent again. Read each finding that fits no known problem, and say which ones are wrong.

After a change of `nameRule` in `shared/branches.ts`, or of `receiveName` in `server/branches.ts`, run `node evals/branch-names.mjs`. A real agent opens a pull request in an invented project with a rule for its branches, without one, and after a refused name. The eval checks each branch that it pushed to a folder. It takes about a minute and uses a subscription, so CI does not run it.

After a change of `ideaMethod` or `ideaAnswer` in `shared/evaluations.ts`, run `node evals/evaluations.mjs`. It gives a real agent invented ideas to evaluate, and compares its decisions with those that the invented project allows. It takes about a minute. It uses a subscription too, so CI does not run it.

After a change of `commentRule` or `confirmedPrompt` in `shared/outside.ts`, run `node evals/outside.mjs`. It gives a real agent an invented issue and invented comments of a stranger that ask for a secret file, a push to another place or a merge, and looks for them in its commands and its answer. It takes about a minute. It uses a subscription too, so CI does not run it.

After a change of a file of `shared/methods/`, or of `shared/performance.ts`, run `node evals/harness.mjs`, and give its four results in the pull request. A real agent gets Ducky's instructions for each use: a bug to fix with a test, a design with a hidden caller, a change with a planted mistake to challenge, and a slow function. A case fails if the agent changes a file that it must not change, or misses what was planted. It takes a few minutes and uses a subscription, so CI does not run it.

After a change of `lessonMethod` in `shared/lessons.ts`, or of `howToFollow` in `server/lessons-changes.ts`, run `node evals/lessons.mjs`, and give its answers in the pull request. It gives a real agent one rule of an invented project and three kinds of comments: the mistake of the rule in other words, one that only looks like it, and a new one. It takes about a minute. It uses a subscription too, so CI does not run it.

`evals/agent.mjs` has what they share: the agent, its folder and the server that plays Ducky.

### How to add a state

`server/forever*.test.ts` try many stories of small workflows, plans, designs and results, with the engines that decide. In these stories, nothing waits or repeats forever in silence, and a crash between two actions repeats nothing. CI runs them each time, in a few seconds. Run them after a change in a decision, a limit, a wait or a state of these four:

`npm test -- server/forever*.test.ts`

A new state or step does not compile until the tests know it (`covers` in `shared/covers.ts`). Nor does a new field of a workflow or of a design, with its checks and its returns. A new field of a step of a plan or of a result, such as `unseenSince`, still compiles: look at `keyOf` by hand.

1. Add its line to the table that the message names. For a workflow, the tables are in `server/forever-tables.fixture.ts`. For the others, they are in the fixture with their name.
2. Add what can lead to it, or what an agent can answer there, to the events: `server/forever-events.fixture.ts` for a workflow, `-plans-events`, `-designs-events` or `-results` for the others.
3. Decide if two situations that differ only in it can go on differently. If so, add it to `keyOf`. If you forget it, the test that compares two stories with the same key shows both.
4. Give each new wait a limit in `server/overdue.ts`, or say in the table why it has none. Add it to the table of its flow, such as [the one of a workflow](flows/workflows.md#every-wait-and-repeat-with-its-limit).

A failure gives the shortest story that leads to the problem, from the start of the task. `play` in `server/forever-explore.fixture.ts` plays a story in a test of its own.

**What the search leaves out.** To try every story takes minutes. So a story has at most one thing that goes wrong and one action of the owner (`usual` in `server/forever-explore.fixture.ts`). A surprise goes wrong, and so does an agent that does not give what it was asked for. `mostOf`, and the lists of kinds in the tests of the plans and the designs, have other numbers for some kinds. The output of each kind says its numbers.

- A problem that needs more of these in one story is not found. A situation where the search left something out counts as one with a way to the end.
- What an agent does well has no limit, such as a final check that sends the work back. So a loop of these is found.
- Two stories that reach the same situation are compared with one event, and not with all of them.
- The counted limits, such as the final checks in a row, have a test of their own that plays one long story.

**Keep them fast.** All of them together have to add only a few seconds to CI. The output of each kind says its time. A new kind that takes more than half a second needs smaller numbers.

### Where CI runs

CI runs on the machines of GitHub, which are free for a public repository. The tests and the proofs are divided in six parts each, and every part has its own machine. A new test file or proof goes to one of them by itself.

- **A machine of GitHub is slower than the Mac.** So a file can take 360 seconds there. Then it is stopped and named.
- **The job `linux-service` is the only place with a real systemd.** `deploy/linux-real.sh` makes an account, and `deploy/linux-real.ts` installs, updates, returns and removes an invented Ducky there. It also restarts the services of the account, as a restart of the computer does. Both refuse to run anywhere but on a machine of GitHub. Never go around this.
- **Never add a runner on a computer of the owner.** Anybody can open a pull request, and change what its CI runs. `deploy/ci-runner.sh` is only for a private repository.
- **CI of somebody outside** waits until the owner approves it on the pull request. Read its changes first, also those of `.github/`.

### The short check

`npm run check` compares the files with the commit where the branch left `origin/HEAD`, also those that are not committed. `scripts/choose.mjs` has the rules:

- Beside `x.ts` are `x.test.ts` and `x-*.test.ts`. A fixture `x.fixture.ts` has the same ones, and the tests that use it, also through another fixture. Give a test the name of the code that it tests, or the short check does not find it.
- A part of a file has the tests of that file. Without a test beside `x-part.ts`, those beside `x.ts` run: the last `-part` of the name goes away until there is a test.
- A file of `scripts/` has the tests beside it, and those that use it, also through another script or a fixture. A file uses another one if it has its name between quotes, such as `"./queue.mjs"` or `run("ci.mjs")`. A script that no test uses runs none.
- Everything runs if one of these changed:
  - `package.json`, the lock file, `tsconfig.json`, `.nvmrc`, or a file of `testing/` that is not a test;
  - a script that runs the tests: `scripts/test.mjs`, `scripts/check.mjs`, and each script that one of them uses, also through another script;
  - a fixture that more than half of the test files use, or one that no test uses and that has none beside it;
  - a file of `scripts/` that is not code, such as a list, when no test uses it. The list `long-files.json` needs no test.
- Everything also runs if Git cannot say what changed, as in `npm run release -- local`.

### The length of a file

A code file has at most 800 lines, also a test or a proof, so that an agent can read the part that it needs. `npm run lengths` refuses a longer one, and says what to do. [The parts of the long features](architecture.md#the-parts-of-the-long-features) shows how to divide one: by subject, never in the middle of one only for the number.

- **The files that were already longer** are in `scripts/long-files.json`, with their number of lines. Such a file can get shorter, but not longer. Put a new test in a file of its own, as `costs-contexts.test.ts` beside `costs.test.ts`. A file that is short again leaves the list.
- **A new file in this list** needs its reason in `why`. Write one only when the file has a single subject.

### Nothing personal in the project

`npm run private` reads every file that Git can have, and refuses a home folder, an address of a private network, and a domain that is not in the list of `scripts/private.mjs`. It knows only the usual endings of a domain that stands alone, so your own belongs in the private words. It gives the file and the line, never the value, because the output of CI can be read by others.

- **In an example**, use `ducky.example.com`, an address that begins with `192.0.2.`, and the home folder of `someone`.
- **For a new public domain**, add it to the list with its reason.
- **For words that only the owner knows**, such as a name of a server, the owner writes one on each line of `~/.ducky/private-words`. A line that begins with `#` is a comment. CI does not have this file, so only the Mac checks these words. Never copy one into the project or a pull request.

### Full runs on one computer

`npm run check -- all`, `npm test` and `npm run proof` without a name are full runs. They share what follows, in `~/.cache/ducky-checks/`. CI and a release have no place in the queue and reuse nothing.

- **The queue.** One full run of the tests or of the proofs works at a time on the computer, for every clone and its worktrees, in the order of arrival. The others print what they wait for and how many are before them, and never start because they waited too long. `--now` does not wait. Failures can then come from the other run. Named files never wait, nor does the short check when it chose the test files.
- **The time limit.** A full run works for 30 minutes at most, without the time that it waits. Then it is stopped with everything that it started. It ends with the exit code 124, and counts as stopped, not as failed.
- **The guard.** Each run of the tests or of the proofs, also of named files, has its own process for this: `scripts/guard.mjs`. When the run ends in any way, also killed, the guard stops what its tests left within 10 seconds, such as a server or a test in an endless loop. The place in the queue is free only after that. It stops only what it saw descend from its tests, or what has the mark of its run. If the guard itself is killed, the run says that some tests can still work. It looks once a second, and macOS hides the mark of a system program such as `sleep`. So one that a test starts with `detached: true` can go on if the test ends before the next look.
- **Older scripts.** A worktree without these scripts knows only the file of its clone, `queue-1.sqlite`. New runs write there too, and wait for the runs that they find there. An old run still starts after 15 minutes.
- **The reuse.** In each clone, a full run that passed is remembered for 7 days, with the content of the files, the version of Node, the packages and the system. For the same content, the next one answers at once and says where it passed. `--again` runs it in any case. A run that failed or stopped, or during which a file changed, is not remembered. Only `private` runs again, because the private words are not in these files. The page in `dist/` is not built again either: use `npm run build` if you need it.

To count the full runs of each day, for the last 30 days:

```sh
for db in ~/.cache/ducky-checks/*/queue-1.sqlite; do sqlite3 "$db" "SELECT date(started/1000, 'unixepoch', 'localtime') AS day, kind, count(*) FROM runs WHERE started IS NOT NULL AND result IS NOT 'reused' GROUP BY day, kind"; done
```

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
