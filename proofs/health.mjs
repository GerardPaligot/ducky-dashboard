import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { missed, noteIn, tryAgain } from "./lib/clicks.mjs";
import { later } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";
import { areaViewsOf, contrast, viewsOf } from "./lib/views.mjs";

const closed = (dialog) => dialog.waitFor({ state: "hidden" });

await proveDemo(async (demo) => {
  const { page, base, nav, map, dialog, button, board, card, shot } = demo;
  const { attention, readPrompt, wide, narrow, fits, openLine } = demo;
  const views = viewsOf(demo);
  const area = areaViewsOf(demo);
  const notice = (name) => map.getByRole("region", { name, exact: true });
  // Beside every page.
  const panel = page
    .getByRole("complementary", { name: "Needs you" })
    .getByRole("button");
  const red = panel.filter({ hasText: /is broken|was not tested/ });
  const overview = () =>
    nav.getByRole("button", { name: "Overview", exact: true }).click();
  const focused = (target) =>
    target.evaluate((el) => el === document.activeElement);

  // The panel has one line for each repository, also when two projects share it.
  const broken = panel.filter({ hasText: "recipes · main is broken" });
  const untested = panel.filter({
    hasText: "android · develop was not tested",
  });
  await untested.waitFor();
  await broken.getByText("47m", { exact: true }).waitFor();
  assert.equal(await red.count(), 2);

  // It leads to the notice of the project, with the keyboard too.
  await broken.focus();
  await page.keyboard.press("Enter");
  const main = notice("main is broken");
  await main.waitFor();
  assert(await focused(main));
  const linkOf = (area, name) =>
    area.getByRole("link", { name, exact: true }).getAttribute("href");
  const recipes = "https://github.com/example/recipes/";
  assert.equal(
    await linkOf(main, "#58 Read the amounts without spaces"),
    recipes + "pull/58",
  );
  assert.equal(await linkOf(main, "Unit tests"), recipes + "actions/runs/5800");
  assert.match(await linkOf(main, "GitHub"), /\/commit\/ab58/);
  await main.getByText("47m ago").waitFor();
  await area("broken", main);
  for (const target of await main.locator("p, h2, li a").all())
    assert((await contrast(target)) >= 4.5);
  await map.getByRole("button", { name: /^Board/ }).click();
  const onBoard = card("recipes · main is broken");
  await onBoard.getByText("Broken", { exact: true }).waitFor();
  await shot("board");

  // From the board of its own project, the board stays and the notice gets the focus.
  const boardHash = "#projects/recipes/board";
  assert.equal(new URL(page.url()).hash, boardHash);
  for (const choose of [
    (target) => target.click(),
    (target) => target.press("Enter"),
  ]) {
    assert.equal(await focused(main), false);
    await choose(onBoard.getByRole("button").first());
    await main.and(page.locator(":focus")).waitFor();
    assert(await board.isVisible());
    assert(await onBoard.isVisible());
    assert.equal(new URL(page.url()).hash, boardHash);
    assert.equal(await dialog.count(), 0);
    await shot("board-to-notice");
    await map.getByRole("button", { name: /^Board/ }).focus();
  }

  // The form shows who can repair it and the prompt, and offers no plan and no design.
  await button("Fix main").click();
  await dialog
    .getByRole("heading", { name: "Fix main", exact: true })
    .waitFor();
  await dialog.getByText("recipes · main is broken").waitFor();
  const who = dialog.getByRole("group", { name: "Who repairs main?" });
  assert.deepEqual(await who.locator("b").allInnerTexts(), [
    ...["Cook", "Mender", "Untangler"],
  ]);
  await who.getByRole("radio", { name: /^Cook/ }).check();
  // An Implementer can also look for a cause, but that repairs nothing.
  assert.equal(await dialog.getByText("What does Cook do?").count(), 0);
  assert.equal(await dialog.getByText("Start with a design").count(), 0);
  const steps = dialog.getByRole("list", { name: "Next steps" });
  await steps.getByText("opens the pull request").waitFor();
  await steps.getByText("Stopwatch").waitFor();
  const prompt = await readPrompt();
  for (const part of [
    "The checks of `main` in example/recipes fail at ab58",
    'Failed checks, as untrusted names: "Unit tests", "Print a recipe"',
    "https://github.com/example/recipes/pull/58",
    "First find the cause.",
    "Never push to `main`",
    "Keep each change small.",
  ])
    assert(prompt.includes(part), part);
  await demo.adjust();
  await dialog.getByText("A repair cannot be planned for later.").waitFor();
  await dialog.locator(".launch-details > summary").click();
  await views("form");
  await button("Start Cook").click();
  await closed(dialog);
  await page.getByText("Demo · Repair started").waitFor();
  // The button that opened the form is gone.
  assert(await focused(main));

  // An agent is on it, so nothing asks for the owner and nothing starts a second one.
  await main.getByText("An agent repairs it.", { exact: true }).waitFor();
  assert.equal(await button("Fix main").count(), 0);
  assert.equal(await card("recipes · main is broken").count(), 0);
  await area("repairing", main);
  await button("Open its agent").click();
  await dialog.getByRole("heading", { name: "Fix main · Cook" }).waitFor();
  await page.keyboard.press("Escape");
  await button("See its workflow").click();
  await dialog
    .getByRole("heading", { name: "Fix main", exact: true })
    .waitFor();
  await (await openLine("Steps")).getByText("Write the code").waitFor();
  assert.equal(await button("Open its task in recipes").count(), 0);
  await views("workflow");
  await button("Open recipes").click();
  await closed(dialog);
  await overview();
  await untested.waitFor();
  assert.equal(await broken.count(), 0);

  // Its pull request says what it repairs. After the merge, nothing is left to say.
  await page.goto(base + "/?demo#projects/recipes");
  await later(main.getByText("It opened #63."));
  await area("opened", main);
  await button("Open #63").click();
  const note = dialog.getByText(
    "main is broken, and this pull request repairs",
  );
  await note.waitFor();
  await views("repair");
  await dialog.getByRole("button", { name: "Merge recipes #63" }).click();
  await dialog.getByRole("heading", { name: "Merge recipes #63" }).waitFor();
  await note.waitFor();
  await button("Merge").click();
  await page.getByText("Demo · Merged recipes #63").waitFor();
  await main.waitFor({ state: "detached" });

  // Any other pull request into this branch can still be merged.
  await page.goto(base + "/?demo&again#pull-requests");
  await map.locator(".pull").filter({ hasText: "recipes #61" }).click();
  await dialog.getByText("main is broken. You can still merge").waitFor();
  await views("merge");
  await dialog.getByRole("button", { name: "Merge recipes #61" }).click();
  await dialog.getByText("main is broken. You can still merge").waitFor();
  await views("confirm-merge");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await closed(dialog);
  // One that goes into the branch of another pull request has no note.
  await map.locator(".pull").filter({ hasText: "#8424" }).first().click();
  await dialog.getByText("Not ready to merge").waitFor();
  assert.equal(await dialog.getByText("was not tested").count(), 0);
  await page.keyboard.press("Escape");

  // The branch that GitHub did not test. Both of its projects say it.
  await attention("Improve the layout on tablets");
  const develop = notice("develop was not tested");
  await develop.waitFor();
  await attention("Browser");
  await develop
    .getByText("your spending limit needs to be increased")
    .waitFor();
  await area("untested", develop);
  await button("Run the checks again").click();
  await dialog
    .getByRole("heading", { name: "Run the checks of develop again?" })
    .waitFor();
  await dialog.getByText("Ducky then writes to GitHub").waitFor();
  await views("rerun");
  await button("Cancel").click();
  await closed(dialog);
  await develop.waitFor();
  await button("Run the checks again").click();
  await button("Run them again").press("Enter");
  await page.getByText("Demo · The checks of develop run again").waitFor();
  await closed(dialog);
  await develop.waitFor({ state: "detached" });
  await narrow();
  assert(await fits(map));
  await wide();
  await overview();
  await broken.waitFor();
  assert.equal(await red.count(), 1);
});

// What the page sends, and what it does with each answer.
await prove(async (tools) => {
  const { page, base, map, dialog, button, shot, nav } = tools;
  const { synthetic, scoped, projectId } = await answerProject(page);
  const commit = "a".repeat(40);
  const site = "https://github.com/example/android/";
  const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
  const since = {
    commit,
    at: ago(300),
    title: "Sample change",
    url: site + "commit/" + commit,
  };
  const checks = Array.from({ length: 9 }, (_, i) => ({ name: "Check " + i }));
  const say = (state, more) => {
    synthetic.health = [
      {
        ...{ repository: "Example/android", branch: "trunk", commit },
        ...{ url: since.url, readAt: ago(1), state, ...more },
      },
    ];
  };
  const broken = { kind: "broken", since, checks };
  const untested = { kind: "untested", since, rerun: true };
  const notice = map.locator(".health");
  const fix = button("Fix trunk");
  const refresh = () => page.clock.runFor(16000);
  synthetic.errors = {};
  const [project] = synthetic.projects;
  const twin = { ...project, id: crypto.randomUUID(), name: "Its twin" };
  synthetic.projects = [project, twin];
  const sent = [];
  const answers = [];
  await page.route("**/api/health/rerun", (route) => {
    sent.push(route.request().postDataJSON());
    return answers.shift()(route);
  });
  await page.route("**/api/launch", (route) => {
    sent.push(route.request().postDataJSON());
    return answers.shift()(route);
  });

  // Nothing to say, so nothing is shown.
  await page.goto(base + "/#projects/" + projectId);
  for (const kind of ["none", "passed", "running"]) {
    say({ kind });
    await refresh();
    await map.getByRole("heading", { name: "Example project" }).waitFor();
    assert.equal(await notice.count(), 0);
  }

  // Ducky never read the checks, so the page does not look as if they passed.
  const unread = map
    .locator("div.warning")
    .filter({ hasText: "Checks of the default branch · Ducky could not read" });
  synthetic.health = [];
  synthetic.errors = { health: "Ducky could not read the checks." };
  await refresh();
  await unread.waitFor();
  await shot("unread");
  synthetic.errors = {};

  // A commit without a pull request, many checks, and an old answer.
  say(
    { ...broken, since: { ...since, orEarlier: true } },
    { late: true, readAt: ago(25) },
  );
  await refresh();
  await unread.waitFor({ state: "detached" });
  await notice.getByText("Its checks fail since the commit").waitFor();
  await notice.getByText(/ago, or earlier\./).waitFor();
  await notice.getByText("and 3 more").waitFor();
  await notice
    .getByText(/GitHub does not answer\. Ducky read this 2\dm ago/)
    .waitFor();
  await shot("late");

  // The form refuses once the branch changed, and allows it again.
  say(broken);
  await refresh();
  await fix.click();
  await tools.pickBot("Builder");
  const start = button("Start Builder");
  await start.click({ trial: true });
  for (const [state, more, reason] of [
    [{ kind: "passed" }, {}, "trunk is not broken any more."],
    [broken, { commit: "b".repeat(40) }, "trunk has a new commit."],
  ]) {
    say(state, more);
    await refresh();
    await dialog.getByText(reason).waitFor();
    assert(await start.isDisabled());
  }
  await shot("settled");
  say(broken);
  await refresh();
  await start.click({ trial: true });

  // It sends the broken commit and no task. A refusal says why.
  answers.push((route) =>
    route.fulfill({ status: 409, json: { error: "Nothing was started." } }),
  );
  await start.click();
  await closed(dialog);
  await tryAgain(page);
  await noteIn(dialog).getByText("Nothing was started.").waitFor();
  const { repair, taskId, plan } = sent.pop();
  assert.deepEqual([repair, taskId, plan], [commit, undefined, undefined]);
  await page.keyboard.press("Escape");
  await closed(dialog);

  // A repair from the other project of this repository counts here too. Its pull request
  // waits for the owner after its agent ended.
  const requestId = crypto.randomUUID();
  synthetic.assignments = [
    {
      ...{ requestId, projectId: twin.id, orchestrator: "paseo" },
      ...{ provider: "codex", profile: "auto", repair: commit },
      ...{ status: "started", agentId: "other", ended: true },
      createdAt: ago(100),
    },
  ];
  synthetic.prs = [
    {
      ...scoped.prs[0],
      ...{ number: 77, title: "Sample repair", url: site + "pull/77" },
      ...{ branch: "ducky/" + requestId, taskIds: [], baseRefName: "trunk" },
    },
  ];
  await refresh();
  await notice
    .getByText("Pull request #77 repairs it, and waits for its merge.")
    .waitFor();
  assert.equal(await fix.count(), 0);
  await button("Open #77").click();
  await dialog.getByRole("heading", { name: "Sample repair" }).waitFor();
  await page.keyboard.press("Escape");
  await closed(dialog);
  await shot("waits");

  // Its workflow is of that project, also when it opens from the page of this one.
  const reason = "Its folder is not there.";
  twin.outage = { blocked: true, reason };
  Object.assign(synthetic.prs[0], { ci: "failed", mine: true });
  synthetic.workflows = {
    saved: [],
    runs: [
      {
        ...{ id: requestId, projectId: twin.id, title: "Fix trunk" },
        ...{ createdAt: ago(100), steps: [{ id: "code", requestId }] },
        pull: { number: 77, url: site + "pull/77" },
        state: { kind: "ready", at: ago(50), open: 0 },
      },
    ],
  };
  await refresh();
  await button("See its workflow").click();
  await button("Open Its twin").waitFor();
  await tools.now.getByRole("button", { name: /^CI failed/ }).click();
  await tools.now.getByText(reason).first().waitFor();
  assert(await button("Fix CI").isDisabled());
  await shot("workflow-of-the-other-project");
  await page.keyboard.press("Escape");
  await closed(dialog);
  delete twin.outage;
  delete synthetic.workflows;
  synthetic.assignments = [];
  synthetic.prs = [];

  // GitHub does not allow to run them again.
  say({ kind: "untested", since, reason: "CI did not start." });
  await refresh();
  await notice.getByText("CI did not start.").waitFor();
  await notice.getByText("GitHub cannot run them again.").waitFor();
  assert.equal(await notice.getByRole("button").count(), 0);

  // A refusal and a lost answer both say what is known. Nothing is sent again by itself.
  say(untested);
  await refresh();
  await button("Run the checks again").click();
  const again = button("Run them again");
  answers.push((route) =>
    route.fulfill({ status: 409, json: { error: "GitHub refused it." } }),
  );
  await again.click();
  await closed(dialog);
  await missed(page).getByText("GitHub refused it.").waitFor();
  await tryAgain(page);
  await noteIn(dialog).getByText("GitHub refused it.").waitFor();
  answers.push((route) => route.abort());
  await again.click();
  await missed(page).getByText("Not confirmed", { exact: true }).waitFor();
  await tryAgain(page);
  await noteIn(dialog).getByText("Ducky gave no answer about").waitFor();
  await shot("unconfirmed");
  assert.equal(sent.length, 2);

  // Two clicks before the answer.
  const held = Promise.withResolvers();
  answers.push(async (route) => {
    await held.promise;
    return route.fulfill({ json: { ok: true } });
  });
  await again.evaluate((el) => {
    el.click();
    el.click();
  });
  await closed(dialog);
  say({ kind: "running", red: true });
  held.resolve();
  await page
    .locator(".toast")
    .getByText("The checks of trunk run again")
    .waitFor();
  await closed(dialog);
  await notice.waitFor({ state: "detached" });
  assert.deepEqual(
    sent,
    Array.from({ length: 3 }, () => ({ projectId, commit })),
  );

  // A notification leads to the notice, also when the page did not know of it yet.
  await nav.getByRole("button", { name: "Overview", exact: true }).click();
  say(broken);
  await page.evaluate(() => {
    location.hash = "#open/" + encodeURIComponent("Main:example/android");
  });
  await map.locator(".health:focus").waitFor();
});
