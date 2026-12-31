import assert from "node:assert/strict";
import { sends } from "./lib/clicks.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";
import { areaViewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

// The demo plays the server, so nothing here starts an agent or opens a pull request.
const reviewing = 61;
const unanswered = 62;
const secret = 63;
const opened = 64;
const squashed = 66;

const placeName = "Where do the bots review?";

const focused = (at) => at.evaluate((el) => el === document.activeElement);

await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, tabs, rows, shot } = demo;
  const { narrow, wide, fits, pickBot, adjust, field, nav } = demo;
  const { now, newAgent, openLine, openMore } = demo;
  const views = areaViewsOf(demo);
  const { keyboard } = page;
  const visit = async (hash) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + hash);
  };
  const taskOf = async (number) => {
    await visit(`projects/songs/tasks/example%2Fsongs%23${number}`);
    await openLine("Review comments");
  };
  const said = (text) =>
    page.locator(".toast").filter({ hasText: text }).waitFor();
  const tab = async (project) => {
    await visit("projects/" + project);
    await tabs.getByText("Workflow").click();
  };

  // The setting of a project. It changes nothing before the owner chooses.
  const { line } = workflowIn(page);
  const [review, pull, findings] = ["Review", "Pull request", "Findings"].map(
    line,
  );
  const where = review.choice(placeName);
  const summary = pull.choice("Add a summary to the pull request");
  const order = async () =>
    (await map.locator(".task-line > summary > h3").allInnerTexts()).slice(
      0,
      5,
    );
  await tab("recipes");
  await review.open();
  await pull.open();
  await where.is("On GitHub");
  assert.deepEqual(await where.group.getByRole("button").allInnerTexts(), [
    ...["", "On GitHub", "In Ducky first"],
  ]);
  // The summary does nothing there.
  assert.equal(await summary.group.count(), 0);
  assert.deepEqual(await order(), [
    ...["Design", "Code", "Pull request", "Review", "Findings"],
  ]);
  await views("setting-github", map, where.group);
  await where.value("In Ducky first").focus();
  await keyboard.press("Enter");
  await said("Choice saved");
  await where.is("In Ducky first");
  // The lines changed places, and the focus did not move.
  assert(await focused(where.value("In Ducky first")));
  assert.deepEqual(await order(), [
    ...["Design", "Code", "Review", "Findings", "Pull request"],
  ]);
  await later(page.locator(".toast"), { state: "hidden" });
  await summary.is("Yes");
  await summary.value("No").focus();
  await keyboard.press("Space");
  await said("Choice saved");
  await summary.is("No");
  assert(await focused(summary.value("No")));
  await later(page.locator(".toast"), { state: "hidden" });
  await views("setting-ducky", map, where.group);
  // Nobody has to post on GitHub, so nothing warns about a quiet bot.
  await review.bot("Quiet taster").click();
  await said("Workflow saved");
  await findings.open();
  assert.equal(await map.getByText("does not post comments").count(), 0);

  // The choice of one task starts at the setting, and does not change it.
  const start = async (title) => {
    await rows.getByText(title).click();
    await openMore();
    await newAgent.click();
  };
  const choice = dialog.getByRole("combobox", { name: placeName });
  const steps = dialog.getByRole("list", { name: "Next steps" });
  const team = async () =>
    (await steps.getByRole("listitem").allInnerTexts()).map((text) =>
      text.replace(/\s+/g, " ").trim(),
    );
  const promptTabs = async () => {
    await button("See the full prompts").click();
    const names = await dialog.getByRole("tab").allTextContents();
    await button("Back").click();
    return names;
  };
  const promptOf = async (name) => {
    await button("See the full prompts").click();
    await dialog.getByRole("tab", { name, exact: true }).click();
    const text = dialog.getByRole("tabpanel", { name }).locator("pre");
    return { text: await text.innerText(), pre: text };
  };
  const posted = dialog.getByText("Reviews are posted as");
  await visit("projects/songs/tasks");
  await start("Print the words of a song");
  await pickBot("Drummer");
  await choice.waitFor();
  assert.equal(await choice.inputValue(), "ducky");
  assert.deepEqual(await team(), [
    "Drummer commits the work",
    "Reviewers for this task Listener · Reviewer Tuner · Reviewer review",
    "Drummer fixes the findings",
    "Drummer opens the pull request",
    "You merge",
  ]);
  assert.equal(await posted.count(), 0);
  assert.equal(await dialog.getByText("not post on GitHub").count(), 0);
  await button("Start Drummer").click({ trial: true });
  await views("start-ducky", dialog, choice);
  assert.deepEqual(await promptTabs(), [
    "Start",
    "Commit",
    "Review · Listener",
    "Review · Tuner",
    "Fix findings",
    "Open PR",
  ]);
  const commit = await promptOf("Commit");
  assert.match(commit.text, /Do not push, do not open a pull request/);
  await views("prompt-commit", dialog, commit.pre);
  await button("Back").click();
  // Each blank of a prompt has a name.
  for (const name of ["Review · Listener", "Fix findings", "Open PR"]) {
    const { text, pre } = await promptOf(name);
    // The agent writes its own commit there, and the branch that it pushed.
    const blanks = (text.match(/<[a-z][a-zA-Z ,]+>/g) ?? []).filter(
      (blank) => !blank.startsWith("<full SHA") && blank !== "<branch>",
    );
    assert(blanks.length > 0, name);
    assert.deepEqual(
      [...new Set(blanks)].sort(),
      [...new Set(await pre.locator("mark").allTextContents())].sort(),
      name,
    );
    if (name === "Fix findings") await views("prompt-fix", dialog, pre);
    await button("Back").click();
  }
  // Without a reviewer, there is nothing to choose.
  const wanted = dialog.getByRole("group", { name: "Reviewers for this task" });
  await wanted.getByLabel("Listener").uncheck();
  await wanted.getByLabel("Tuner").uncheck();
  await choice.waitFor({ state: "detached" });
  await wanted.getByLabel("Listener").check();
  assert.equal(await choice.inputValue(), "ducky");
  await choice.focus();
  await keyboard.press("O");
  assert.equal(await choice.inputValue(), "github");
  await posted.waitFor();
  assert.deepEqual((await team()).slice(0, 2), [
    "Drummer opens the pull request",
    "Reviewers for this task Listener · Reviewer Tuner · Reviewer review",
  ]);
  await views("start-github", dialog, choice);

  // The longest list of steps, with a final check and Ducky that merges.
  await visit("projects/plants/tasks");
  await start("Sort the plants by room");
  await pickBot("Gardener");
  assert.equal(await choice.inputValue(), "github");
  await choice.selectOption("ducky");
  assert.equal((await team()).length, 6);
  await views("start-final", dialog, choice);
  await visit("projects/songs/tasks");
  await start("Print the words of a song");
  await pickBot("Drummer");
  await choice.selectOption("github");

  // A plan keeps the choice, also when the setting is another one.
  await adjust();
  await dialog.getByLabel("Start later").check();
  await field("Agent to wait for").selectOption({ index: 1 });
  await button("Plan Drummer").click();
  await dialog.locator(".launch-actions").waitFor({ state: "detached" });
  await button("Close").click();
  await nav.getByRole("button", { name: "Overview" }).click();
  const planned = map
    .locator(".plan .row")
    .filter({ hasText: "Print the words of a song" });
  await planned.click();
  await button("Change").click();
  await choice.waitFor();
  assert.equal(await choice.inputValue(), "github");
  await choice.selectOption("ducky");
  await button("Plan Drummer").click();
  await said("Plan changed");
  await dialog.waitFor({ state: "detached" });
  await planned.click();
  await dialog.getByRole("heading", { name: "Next steps" }).waitFor();
  assert.deepEqual(
    await steps.locator("li > b").allTextContents(),
    [
      ["Commit the work", "Review it", "Review it"],
      ["Fix the findings", "Open the pull request"],
    ].flat(),
  );
  await shot("plan-dark");
  await button("Start now").click();
  await dialog.waitFor({ state: "detached" });

  // A task in review, with a long path, a long word and a text that looks like HTML.
  const found = dialog.getByRole("region", { name: "Findings in Ducky" });
  const items = found.getByRole("list", { name: "Findings" }).locator("> li");
  const item = (text) => items.filter({ hasText: text });
  await taskOf(reviewing);
  await now.getByText("In review on this Mac").waitFor();
  await found.getByText("2 findings: 2 without an answer.").waitFor();
  assert.equal(await items.count(), 2);
  await item("app/words/lines.tsx:48").getByText("Listener").waitFor();
  await item("app/words/lines.tsx:48")
    .getByText('**a chord** named <img src="https://example.com/a.png">')
    .waitFor();
  assert.equal(await items.locator("img, a, strong").count(), 0);
  assert.equal(await button("Send again").count(), 0);
  await views("in-review", dialog, found);
  // Another reviewer still works, and the author already corrects. Both have their line.
  await now.getByText("Tuner is working.").waitFor();
  await now
    .getByText(
      "Drummer corrects 1 finding. 1 more finding waits until its turn ends.",
    )
    .waitFor();
  await openLine("Steps");
  const lines = dialog.locator(".run-steps li");
  const slow = lines.filter({ hasText: "Tuner" });
  await slow.getByText("Working", { exact: true }).waitFor();
  const fixing = lines.filter({ hasText: "Corrects 1 finding" });
  await fixing.getByText("Now", { exact: true }).waitFor();
  await fixing.getByText("1 more finding waits until its turn ends").waitFor();
  // Each one has its time.
  const times = now.locator(".card-times");
  await times.getByText("Tuner", { exact: true }).waitFor();
  await times.getByText("Drummer", { exact: true }).waitFor();
  assert.equal(await times.locator(".step-time").count(), 2);
  // Its agent is at work, so no row says that it is unavailable.
  const agents = await openLine("Agents");
  assert.equal(await agents.getByText(/unavailable/i).count(), 0);
  await views("both-at-work", dialog, fixing);
  await visit("projects/songs/tasks");
  await rows
    .filter({ hasText: "Show the chords above the words" })
    .getByText("In review on this Mac")
    .waitFor();

  // One finding has no answer.
  await taskOf(unanswered);
  await now.getByText("Waits for you").waitFor();
  await now.getByText("1 finding has no answer.").waitFor();
  await found
    .getByText("3 findings: 1 fixed, 1 not fixed, 1 without an answer.")
    .waitFor();
  await item("queue.ts:77").getByText("Open", { exact: true }).waitFor();
  await item("offline.ts:31").getByText("Fixed", { exact: true }).waitFor();
  await item("offline.test.ts")
    .getByText("The tests cannot fill a disk")
    .waitFor();
  await found.getByText("2 of 5 criteria were not tested").waitFor();
  await views("unanswered", dialog, now);
  await views("answers", dialog, found);
  await button("Send again").focus();
  await keyboard.press("Enter");
  await button("Send again").waitFor({ state: "detached" });
  assert(await focused(now));
  await later(found.getByText("3 findings: 2 fixed, 1 not fixed."));
  await later(now.getByText("Ready for you"));
  // The other way opens the pull request without the answer.
  await taskOf(unanswered);
  await button("Open the pull request anyway").focus();
  await keyboard.press("Enter");
  await button("Open the pull request anyway").waitFor({ state: "detached" });
  assert(await focused(now));
  await later(now.getByText("Ready for you"));
  await now.getByText("1 finding stays open.").waitFor();

  // A secret holds the pull request until the owner says that it was replaced.
  await taskOf(secret);
  await now.getByText("Waits for you").waitFor();
  await item("config.ts:4").getByText("Open", { exact: true }).waitFor();
  await item("config.ts:4").getByText("It stays open after the fix").waitFor();
  await views("secret", dialog, found);
  await button("I replaced the secret in server/words/config.ts:4").focus();
  await keyboard.press("Enter");
  await item("config.ts:4").getByText("Fixed", { exact: true }).waitFor();
  await item("config.ts:4").getByText("You replaced the secret").waitFor();
  // The button is gone, and the focus stays on the line that had it.
  await dialog.locator("[data-line=comments] > summary:focus").waitFor();
  await later(now.getByText("Ready for you"));

  // The commits of this pull request are not the reviewed ones.
  await taskOf(squashed);
  await now.getByText("Waits for you").waitFor();
  await now.getByText("does not have the last commits").waitFor();
  const goOn = button("Go on with this pull request");
  await now.getByText("only if the pull request has all the work").waitFor();
  await views("other-commits", dialog, goOn);
  await goOn.focus();
  await keyboard.press("Enter");
  await goOn.waitFor({ state: "detached" });
  assert(await focused(now));
  await later(now.getByText("Ready for you"));

  // The pull request came after the review. A long list shows its start.
  await taskOf(opened);
  await found.getByText("12 findings: 10 fixed, 2 not fixed.").waitFor();
  assert.equal(await items.count(), 10);
  await found.getByRole("button", { name: "Show 2 more" }).focus();
  await keyboard.press("Enter");
  assert.equal(await items.count(), 12);
  assert(await focused(items.nth(10)));
  await views("after-review", dialog, now);

  // Another review of that pull request writes in Ducky too.
  await openMore();
  await button("Review PR").click();
  await pickBot("Listener");
  const here = dialog.getByText("This review also writes there");
  await here.waitFor();
  assert.equal(await posted.count(), 0);
  await adjust();
  assert.equal(await dialog.getByLabel("Post the review on GitHub").count(), 0);
  await views("by-hand", dialog, here);
  const { text } = await promptOf("Start");
  assert.match(text, /Write nothing on GitHub/);
  await narrow();
  assert(await fits(dialog));
  await wide();
});

// Outside the demo: what loads, what fails, what is empty and what was removed.
await prove(async (demo) => {
  const { page, base, dialog, button, shot, narrow, fits } = demo;
  const { now, openLine } = demo;
  const { projectId, scoped, synthetic } = await answerProject(page);
  const [listener] = synthetic.bots;
  const [id, reviewer] = [crypto.randomUUID(), crypto.randomUUID()];
  const at = new Date().toISOString();
  const commit = "c".repeat(40);
  const counts = { found: 0, fixed: 0, refused: 0, open: 0, secrets: 0 };
  const run = {
    ...{ id, projectId, taskId: "123", title: "Example task", createdAt: at },
    ...{ state: { kind: "waiting", step: "review" } },
    ...{ local: { ...counts, commit, sends: [] } },
    steps: [
      { id: "code", requestId: id },
      { id: "review", requestId: reviewer, by: listener.id, review: "done" },
    ],
  };
  const show = (more = {}) => {
    const workflows = { saved: [], runs: [{ ...run, ...more }] };
    Object.assign(synthetic, { workflows });
    Object.assign(scoped, { workflows });
  };
  const [code, first] = run.steps;
  show({ steps: [code, { ...first, review: "waiting" }] });
  let answer;
  await page.route("**/api/workflows/*/findings", async (route) => {
    assert(route.request().url().endsWith(`/api/workflows/${id}/findings`));
    const json = await answer;
    return route.fulfill(
      json
        ? { json }
        : { status: 500, json: { error: "Ducky could not read them." } },
    );
  });
  const found = dialog.getByRole("region", { name: "Findings in Ducky" });
  const at123 = `${base}/#projects/${projectId}/tasks/123`;
  // Before the first review, there is nothing to open.
  await page.goto(at123);
  await openLine("Steps");
  const line = dialog.getByRole("heading", { name: "Review comments" });
  assert.equal(await line.count(), 0);
  show();
  const reload = async () => {
    await page.reload();
    await openLine("Review comments");
  };
  let give;
  answer = new Promise((resolve) => (give = resolve));
  await reload();
  await found.getByText("Reading the findings…").waitFor();
  give();
  await found.getByRole("alert").getByText("could not read").waitFor();
  assert.equal(await found.getByRole("listitem").count(), 0);
  await shot("failed");
  answer = { reports: [], reviews: [], findings: [] };
  await found.getByRole("button", { name: "Retry" }).focus();
  await page.keyboard.press("Enter");
  await found.getByText("No bot has sent its review yet.").waitFor();
  await dialog.locator(".local-findings:focus").waitFor();
  assert.equal(await found.getByRole("alert").count(), 0);
  const review = { id: reviewer, runId: id, botId: listener.id, at, commit };
  answer = { reports: [], reviews: [review], findings: [] };
  await reload();
  // Another bot can still find something.
  await found.getByText("Nothing found yet.").waitFor();
  show({ state: { kind: "waiting", step: "open" } });
  await reload();
  await found.getByText("The bots found nothing.").waitFor();
  await shot("nothing-found");
  // Nobody can fix it, so nothing can be sent again.
  const problem = {
    ...{ id: reviewer + ".1", runId: id, reviewer, botId: listener.id },
    ...{ at, commit, type: "fix", file: "app/a.ts", text: "It never ends." },
  };
  answer = { reports: [], reviews: [review], findings: [problem] };
  const note = "1 finding has no answer. Nobody fixes them in this project.";
  show({
    state: { kind: "waiting", step: "fix", you: true, note },
    local: { ...run.local, found: 1, open: 1, unanswered: true },
  });
  const posts = [];
  await page.route("**/api/workflows", (route) => {
    posts.push(route.request().postDataJSON());
    show({ state: { kind: "waiting", step: "open" } });
    return route.fulfill({ json: { ok: true } });
  });
  await reload();
  // An agent of the task needs the owner too, and comes first.
  await now.getByRole("button", { name: /Its workflow$/ }).click();
  await now.getByText(note).waitFor();
  assert.equal(await button("Send again").count(), 0);
  await shot("nobody-fixes");
  const anyway = button("Open the pull request anyway");
  await sends(page, "/api/workflows", () => anyway.click());
  await anyway.waitFor({ state: "detached" });
  assert.deepEqual(posts, [{ type: "anyway", id }]);
  // The texts go away after a time, and the rest stays.
  const old = {
    ...{ id: reviewer + ".0", runId: id, reviewer, botId: listener.id },
    ...{ at, commit, type: "fix", answer: { kind: "fixed", at, commit } },
  };
  answer = { reports: [], reviews: [review], findings: [old] };
  await reload();
  await found.getByText("removes the texts 90 days after").waitFor();
  await found.getByText("Fixed", { exact: true }).waitFor();
  await shot("removed");

  // The card and the steps say the same about the corrections, wherever these are.
  const [message, writer] = [crypto.randomUUID(), "writer"];
  const correct = (step, status, counted) => {
    show({
      state: { kind: "waiting", step },
      local: { ...run.local, sends: [message], ...counted },
      steps: [
        code,
        { ...first, review: step === "review" ? "working" : "done" },
        { id: "fix", requestId: message, by: "author" },
      ],
    });
    const agents = [
      {
        ...{ ...scoped.agents[0], id: writer, unread: false },
        status: status ?? "done",
      },
    ];
    const launch = {
      ...{ requestId: message, projectId, workflow: id, status: "started" },
      ...{ profile: "findings-fixer", existingAgentId: writer },
      ...{ orchestrator: "paseo", provider: "codex", createdAt: at },
    };
    const assignments = status ? [launch] : [];
    for (const data of [synthetic, scoped])
      Object.assign(data, { agents, assignments, prs: [] });
  };
  const says = async (card, label, ...lines) => {
    await page.reload();
    await now.getByText(card).waitFor();
    await openLine("Steps");
    const step = dialog
      .locator(".run-steps li")
      .filter({ hasText: "Fix the findings" });
    await step.getByText(label, { exact: true }).waitFor();
    for (const text of lines) await step.getByText(text).waitFor();
  };
  correct("review", undefined, { correcting: 1, queued: 0 });
  const [unsent, silent] = ["has not started to correct", "has not answered"];
  await says(unsent + " 1 finding.", "Waiting to start", unsent);
  await shot("not-started");
  correct("review", "done", { correcting: 1, queued: 1 });
  const waits = "1 more finding waits";
  await says(silent + " 1 finding. " + waits, "No answer yet", silent, waits);
  await shot("no-answer");
  // Every reviewer ended, and the first message still has its turn.
  correct("fix", "running", { correcting: 2, queued: 2 });
  const later = "2 more findings wait until its turn ends";
  const corrects = "corrects 2 findings";
  await says(corrects + ". " + later, "Now", corrects, later);
  await shot("later-findings");
  await narrow();
  assert(await fits(dialog));
});
