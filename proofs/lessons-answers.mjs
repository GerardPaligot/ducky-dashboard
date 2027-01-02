import assert from "node:assert/strict";
import { bot } from "./lib/bots.mjs";
import { prove } from "./lib/demo.mjs";
import { missed, tryAgain } from "./lib/clicks.mjs";
import { later } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";
import { lessonTools, sizesOf } from "./lib/lessons.mjs";

// Outside the demo: what the page sends, and what it keeps when an answer is bad.
await prove(async (demo) => {
  const { page, base, nav, dialog, button, shot } = demo;
  const { brought, learning, learn, card, rule, text } = lessonTools(demo);
  const { choose, inCard, tab, enter, focused, line } = lessonTools(demo);
  const { asked, opened, openCard, leaveCard, dropped } = lessonTools(demo);
  const { board, needs } = lessonTools(demo);
  const { projectId, synthetic } = await answerProject(page);
  const assistant = bot("p1", "Helper", { kind: "assistant" });
  synthetic.bots = [bot("p1", "Builder"), assistant];
  synthetic.errors = {};
  const now = Date.now();
  const ago = (days) => new Date(now - days * 24 * 3600000).toISOString();
  const [one, two, three] = [1, 2, 3].map(() => crypto.randomUUID());
  const lesson = (state, more) => ({
    ...{ id: crypto.randomUUID(), projectId, createdAt: ago(1) },
    ...{ pulls: [], rules: [], state: { at: ago(1), ...state }, ...more },
  });
  const proposed = lesson(
    { kind: "proposed" },
    {
      pulls: [7, 8, 9].map((number) => ({ number, mergedAt: ago(2) })),
      rules: [
        {
          ...{ id: one, type: "add", how: "check", file: "lint.config.js" },
          text: "First rule.",
          comments: [7, 8, 9].map((pull) => ({ id: pull * 10, pull })),
        },
        ...[two, three].map((id) => ({
          ...{ id, type: "remove", file: "AGENTS.md", text: "Another rule." },
          reason: "Nobody needs it.",
        })),
      ],
    },
  );
  const say = (...list) => {
    synthetic.lessons = { list, weekly: [] };
  };
  const refresh = () => page.clock.runFor(16000);
  const sent = [];
  const answers = [];
  const accept = (route) => route.fulfill({ json: { ok: true } });
  const refuse = (error) => (route) =>
    route.fulfill({ status: 409, json: { error } });
  for (const path of ["change-lesson", "launch"])
    await page.route("**/api/page/" + path, (route) => {
      sent.push(route.request().postDataJSON());
      return answers.shift()(route);
    });
  const reviewer = crypto.randomUUID();
  const review = {
    ...{ id: reviewer, projectId, pull: 7, botId: synthetic.bots[0].id },
    ...{ waited: { place: 0, ci: 0, you: 0 }, asked: 0, use: "reviewer" },
    ...{ startedAt: ago(1), endedAt: ago(1), end: "finished", cost: {} },
  };
  await page.route("**/api/page/results?*", (route) =>
    route.fulfill({
      json: {
        ...{ since: ago(6), repository: "example/android", steps: [review] },
        findings: [],
        ...{ pulls: [], works: [], checks: [], causes: [], workCauses: [] },
      },
    }),
  );
  const link = "#open/" + encodeURIComponent("Lessons:" + projectId);

  // A notification leads to the panel.
  say(proposed);
  await page.goto(base + "/" + link);
  await opened();
  assert.equal(new URL(page.url()).hash, "#projects/" + projectId);

  // What the owner wrote stays through a refresh, a reload and a refusal.
  const mine = "My own words.";
  await text(1).fill(mine);
  await refresh();
  assert.equal(await text(1).inputValue(), mine);
  await page.reload();
  await openCard();
  assert.equal(await text(1).inputValue(), mine);
  answers.push(refuse("Something else is wrong."));
  await enter(choose("Accept", 1));
  const alert = rule(1).getByRole("alert");
  await alert.getByText("Something else is wrong.").waitFor();
  await rule(1).getByText("To decide", { exact: true }).waitFor();
  assert.equal(await text(1).inputValue(), mine);
  // Nobody knows what became of this one.
  answers.push((route) => route.abort());
  await enter(choose("Accept", 1));
  await alert.getByText("Ducky gave no answer about").waitFor();
  assert.equal(await text(1).inputValue(), mine);
  await shot("no-answer");
  await page.reload();
  await openCard();
  assert.equal(await text(1).inputValue(), mine);
  const decide = (id, answer, words) => ({
    ...{ type: "decide", id: proposed.id, rule: id, answer },
    ...(words && { text: words }),
  });
  assert.deepEqual(
    sent.splice(0),
    [1, 2].map(() => decide(one, "accepted", mine)),
  );

  // Two quick decisions show at once, and go one after the other.
  const held = Promise.withResolvers();
  answers.push(async (route) => {
    await held.promise;
    return accept(route);
  }, accept);
  await enter(choose("Accept", 1));
  await enter(choose("Refuse", 2));
  await card.getByText("1 to decide").waitFor();
  assert.equal(sent.length, 1);
  // Meanwhile the owner goes on writing, and that is not lost either.
  await text(1).fill(mine + " And more.");
  const ready = structuredClone(proposed);
  Object.assign(ready.rules[0], { answer: "accepted", text: mine });
  Object.assign(ready.rules[1], { answer: "refused" });
  say(ready);
  held.resolve();
  await later(page.locator(".toast").getByText("Rule refused"));
  assert.deepEqual(sent.splice(0), [
    decide(one, "accepted", mine),
    // Without new words, the text on this page can be older than that of Ducky.
    decide(two, "refused"),
  ]);
  await refresh();
  assert.equal(await text(1).inputValue(), mine + " And more.");
  answers.push(accept);
  ready.rules[2].answer = "refused";
  await enter(choose("Refuse", 3));
  await card.getByText("Save your text of rule 1 first.").waitFor();
  assert(await inCard("Apply").isDisabled());
  await button("Undo the text of rule 1").click();
  assert.equal(await text(1).inputValue(), mine);
  sent.length = 0;

  // The launch names the proposals and no task. A refusal says why.
  await enter(inCard("Apply"));
  await demo.pickBot("Builder");
  answers.push(refuse("The rules changed."));
  await button("Start Builder").click();
  await missed(page).getByText("The rules changed.").waitFor();
  await tryAgain(page);
  const [{ lessons, taskId, plan, prompt }] = sent.splice(0);
  assert.deepEqual(
    [lessons, taskId, plan],
    [proposed.id, undefined, undefined],
  );
  assert(prompt.includes(mine) && !prompt.includes("Another rule."));
  // Another page took an answer back, so nothing can start.
  ready.rules[2].answer = undefined;
  await refresh();
  await dialog.getByText("Accept or refuse each rule first.").waitFor();
  assert(await button("Start Builder").isDisabled());
  await shot("form-refused");
  // The panel behind it has the same news.
  await page.keyboard.press("Escape");
  await card.getByText("1 to decide").waitFor();
  await leaveCard();

  // A stopped one needs the owner too, and closing it takes it away everywhere.
  const reason = "The agent ended without an answer that Ducky can read.";
  const countOf = async () => Number(await board.locator("code").innerText());
  for (const [size, resize] of sizesOf(demo)) {
    await resize();
    await page.reload();
    await board.waitFor();
    const stopped = lesson({ kind: "stopped", reason });
    say(stopped);
    await refresh();
    await asked.getByText("Learning stopped").waitFor();
    await asked.getByText(reason).waitFor();
    const before = await countOf();
    await openCard();
    await card.getByText(reason).waitFor();
    assert(await demo.fits(card));
    await shot("stopped-" + size);
    answers.push((route) => {
      say();
      return accept(route);
    });
    await enter(inCard(dropped));
    await card.waitFor({ state: "detached" });
    await asked.waitFor({ state: "detached" });
    // The next key goes on from here, and not from the top of the page.
    await focused(needs);
    assert.equal(await countOf(), before - 1);
    assert.deepEqual(sent.splice(0), [{ type: "close", id: stopped.id }]);

    // Another device closed the proposals while the panel was open here.
    say(proposed);
    await refresh();
    await openCard();
    await text(1).focus();
    // They applied it, or closed it.
    const launch = crypto.randomUUID();
    if (size === "phone") say();
    else say({ ...proposed, state: { kind: "applied", at: ago(1), launch } });
    await refresh();
    await card.getByText("Nothing to decide any more.").waitFor();
    assert.equal(await card.getByRole("textbox").count(), 0);
    assert.equal(await inCard(dropped).count(), 0);
    // The keyboard is still in the panel.
    await opened();
    assert(await demo.fits(card));
    await shot("gone-" + size);
    await enter(inCard("Close"));
    await card.waitFor({ state: "detached" });
    assert.equal(await asked.count(), 0);
    await focused(needs);
    assert.deepEqual(sent, []);

    // A late answer does not close what the owner opened meanwhile.
    say(lesson({ kind: "stopped", reason }));
    await refresh();
    await openCard();
    const late = new Promise((resolve) =>
      answers.push((route) => resolve(() => accept(route))),
    );
    await enter(inCard(dropped));
    const answerNow = await late;
    await leaveCard();
    await page.keyboard.press("Control+k");
    const search = dialog.getByLabel("Search");
    await search.waitFor();
    const answered = page.waitForResponse("**/api/page/change-lesson");
    await answerNow();
    await answered;
    await page.clock.runFor(1000);
    assert(await search.isVisible());
    await page.keyboard.press("Escape");
    await search.waitFor({ state: "detached" });
    sent.length = 0;

    // A stopped one also says where to start again.
    say(lesson({ kind: "stopped", reason }));
    await refresh();
    await openCard();
    await enter(inCard("Open Workflow"));
    await card.waitFor({ state: "detached" });
    await line.stateIs("Stopped");
    await tab("Overview");
  }
  await demo.wide();

  // The weekly one waits with its reason. A choice that Ducky refused goes back.
  say(
    lesson(
      { kind: "waiting", note: "Codex is over its limit." },
      { weekly: true },
    ),
  );
  await refresh();
  // A notification says that it waits for its account, and leads to its state.
  await nav.getByRole("button", { name: "Overview", exact: true }).click();
  await page.evaluate((value) => {
    location.hash = value;
  }, link);
  await line.stateIs("Waits to start");
  await line.open();
  await learning.getByText("Codex is over its limit.").waitFor();
  assert.equal(new URL(page.url()).hash, `#projects/${projectId}/workflow`);
  assert.equal(await dialog.count(), 0);
  assert(await learn.isEnabled());
  await shot("waiting");
  await tab("Results");
  await brought.getByText(/Ducky counts since /).waitFor();
  await brought.getByRole("row").filter({ hasText: "Builder" }).waitFor();
  await tab("Workflow");
  await line.open();
  const weekly = line.choice("When does it learn?");
  answers.push(refuse("This project is not in Ducky any more."));
  await weekly.value("Every week").click();
  await learning
    .getByRole("alert")
    .getByText("This project is not in Ducky any more.")
    .waitFor();
  await weekly.is("When I ask");

  // The rules that nobody wrote. GitHub does not answer, then a pull request has them.
  const launchId = crypto.randomUUID();
  const written = lesson(
    { kind: "applied", launch: launchId },
    { rules: ready.rules },
  );
  synthetic.workflows = {
    saved: [],
    runs: [
      {
        ...{ id: launchId, projectId, lessons: written.id, title: "Rules" },
        ...{ createdAt: ago(1), steps: [] },
        state: { kind: "stopped", step: "code", at: ago(1), reason: "Sample" },
      },
    ],
  };
  say(written);
  await refresh();
  const last = learning.getByRole("group", { name: "The last time" });
  await learning.getByText("No pull request has the last rules.").waitFor();
  assert(await learn.isDisabled());
  for (const error of [
    "Ducky could not check if a pull request has these rules.",
    "#7 has these rules already.",
  ]) {
    answers.push(refuse(error));
    await last.getByRole("button", { name: /^Show the proposals/ }).click();
    await last.getByRole("alert").getByText(error).waitFor();
  }
  await shot("reopen-refused");
  synthetic.workflows = undefined;

  // Only an agent that Ducky cannot see can be closed at work.
  const seen = {
    ...synthetic.agents[0],
    ...{ id: "learner", title: "Project rules", status: "running" },
  };
  const working = lesson({ kind: "working" }, { pulls: proposed.pulls });
  synthetic.assignments = [
    {
      ...{ requestId: working.id, projectId, profile: "lesson-finder" },
      ...{ orchestrator: "paseo", provider: "codex", status: "started" },
      ...{ agentId: seen.id, createdAt: ago(0) },
    },
  ];
  synthetic.agents.push(seen);
  say(working);
  await refresh();
  await last.getByRole("button", { name: "Open its agent" }).waitFor();
  const close = last.getByRole("button", { name: "Close" });
  assert.equal(await close.count(), 0);
  synthetic.errors = { paseo: "Paseo does not answer." };
  await refresh();
  answers.push(refuse("Its agent still works. Stop that agent first."));
  await close.click();
  await last.getByRole("alert").getByText("Its agent still works.").waitFor();
  await shot("unseen");
  synthetic.errors = {};
  say();
  await refresh();

  // Two clicks start one agent.
  sent.length = 0;
  const slow = Promise.withResolvers();
  answers.push(async (route) => {
    await slow.promise;
    return accept(route);
  });
  await learn.evaluate((el) => {
    el.click();
    el.click();
  });
  say(lesson({ kind: "working" }, { pulls: proposed.pulls }));
  slow.resolve();
  await learning.getByText("An agent reads 3 merged pull requests").waitFor();
  assert.deepEqual(sent, [{ type: "learn", projectId }]);

  // A project that has results but no bots any more still shows them.
  synthetic.bots = [];
  say();
  await refresh();
  await learning.getByText("This project has no Assistant.").waitFor();
  assert(await weekly.value("Every week").isDisabled());
  assert(await learn.isDisabled());
  await tab("Results");
  await brought.getByText("1", { exact: true }).first().waitFor();
  await nav.getByRole("button", { name: "Overview", exact: true }).click();
});
