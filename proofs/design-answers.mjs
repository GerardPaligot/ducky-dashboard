import assert from "node:assert/strict";
import { withServices } from "../shared/services.ts";
import { countWords, wordLimit } from "../shared/designs.ts";
import { launchBranch } from "../shared/launch.ts";
import { bot } from "./lib/bots.mjs";
import { prove } from "./lib/demo.mjs";
import { noteIn, said, sends, tryAgain } from "./lib/clicks.mjs";
import { openLine, pairedDevice } from "./lib/page.mjs";
import { answerOverview } from "./lib/server.mjs";
import { useTheme, viewsOf } from "./lib/views.mjs";

// The answers of a server whose file changes while the page is open.
await prove(
  async ({ page, base, dialog, button, shot, narrow, wide, fits }) => {
    const views = viewsOf({ page, dialog, shot, narrow, wide, fits });
    const synthetic = await answerOverview(page);
    const projectId = crypto.randomUUID();
    const sage = bot("p1", "Sage", { kind: "architect", picture: "turtle" });
    const cook = bot("p1", "Cook");
    const requestId = crypto.randomUUID();
    const task = { id: "123", title: "Synthetic task", url: "" };
    const versions = { first: "1".repeat(64), second: "2".repeat(64) };
    let orchestrator = "orca";
    let state = { kind: "review", version: versions.first, words: 2 };
    let opinion;
    let detail = {};
    let now = { text: "First version", version: versions.first };
    let failing = false;
    let refused;
    const sent = [];
    let reads = 0;
    // When the server last read everything, on the clock of the page.
    let refreshed = 0;
    let polls = 0;
    const shown = () => ({
      id: "33333333-3333-4333-8333-333333333333",
      ...{ projectId, taskId: task.id, title: task.title, state },
      ...{ path: "specs/synthetic-task.md", opinion },
      createdAt: new Date().toISOString(),
      designer: { agentId: "sample1", botId: sage.id, orchestrator },
      builder: { requestId, botId: cook.id },
    });
    const agent = () => ({
      ...{ ...synthetic.agents[0], orchestrator, status: "done" },
      canOpen: orchestrator === "orca",
      url: orchestrator === "paseo" ? synthetic.agents[0].url : undefined,
      branch: launchBranch(requestId),
    });
    const [sample] = synthetic.agents;
    synthetic.tasks = [task];
    synthetic.errors = {};
    synthetic.bots = [cook, sage];
    synthetic.projects = [
      withServices({
        ...{ id: projectId, name: "Example project", sourceId: "p1" },
        ...{ workspaceName: "Example", workspaceId: "demo" },
        repository: "example/android",
        tasks: { tracker: "asana", kind: "project", id: "345" },
      }),
    ];
    // Each request brings the time of the page, which can reload before the answer.
    await page.addInitScript(() => {
      const send = window.fetch;
      window.fetch = (path, init) => {
        const headers = { ...init?.headers, "x-page-time": Date.now() };
        return send(path, { ...init, headers });
      };
    });
    await page.route(/\/api\/page\/(overview|project|task)/, (route) => {
      if (route.request().url().includes("/api/page/overview")) polls++;
      // The age is never exact.
      synthetic.refresh = refreshed
        ? {
            age:
              Number(route.request().headers()["x-page-time"]) -
              refreshed +
              (polls % 20),
            running: true,
          }
        : undefined;
      const { pathname } = new URL(route.request().url());
      const { designs: _, ...rest } = synthetic;
      const project = { ...rest, agents: [{ ...sample, ...agent() }] };
      return route.fulfill({
        json:
          pathname === "/api/page/task"
            ? { task, prs: [] }
            : pathname === "/api/page/overview"
              ? { ...project, designs: [shown()] }
              : project,
      });
    });
    await page.route(/\/api\/page\/(change-)?design\b/, (route) => {
      const request = route.request();
      if (request.method() === "GET") reads++;
      if (request.method() === "GET")
        return failing
          ? route.fulfill({ status: 502, json: { error: "Git is silent." } })
          : route.fulfill({
              json: {
                design: shown(),
                now,
                file: now && "/work/tree/specs/synthetic-task.md",
                notes: [],
                ...detail,
              },
            });
      const value = request.postDataJSON();
      sent.push(value);
      if (refused)
        return route.fulfill({ status: 409, json: { error: refused } });
      if (value.type === "approve" && value.version !== now?.version)
        return route.fulfill({
          status: 409,
          json: { error: "The design changed since the page showed it." },
        });
      if (value.type === "approve")
        state = { kind: "approved", at: new Date().toISOString() };
      if (value.type === "skip")
        state = { kind: "skipped", at: new Date().toISOString() };
      const assignment = { status: "started", orchestrator };
      return route.fulfill({
        json: value.type === "open" ? { ok: true } : { assignment },
      });
    });
    const panel = dialog.getByRole("region", { name: "Design" });
    const approve = button("Approve and start Cook");
    const open = async (origin = base) => {
      await page.goto("about:blank");
      await page.goto(`${origin}/#projects/${projectId}/tasks/${task.id}`);
      await openLine(dialog, "Design");
    };
    const refresh = () => page.clock.runFor(16_000);
    const text = panel.locator(".design-text");

    // A new version never takes the place of the one that a click is about to approve.
    await open();
    await text.getByText("First version").waitFor();
    now = { text: "Second version", version: versions.second };
    state = { ...state, version: versions.second };
    await refresh();
    await panel.getByText("The file changed.").waitFor();
    await text.getByText("First version").waitFor();
    assert(await approve.isDisabled());
    await views("changed");
    await button("Show the new version").click();
    await text.getByText("Second version").waitFor();
    // A click between two reads approves nothing, and shows the new version.
    now = { text: "Third version", version: "3".repeat(64) };
    await approve.click();
    await panel.getByText("This is the new version.").waitFor();
    await text.getByText("Third version").waitFor();
    assert.equal(sent.at(-1).version, versions.second);
    await approve.click({ trial: true });
    await shot("refused-dark");
    // After an edit in another app, the latest version is there at once.
    now = { text: "Fourth version", version: versions.first };
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await text.getByText("Fourth version").waitFor();
    assert.equal(await panel.getByText("The file changed.").count(), 0);
    // Orca opens the file, and the text has no HTML and no image.
    await button("Open the file in Orca").click();
    await page.getByText("Opened in Orca").waitFor();
    assert.deepEqual(sent.at(-1), { type: "open", id: shown().id });
    await panel.getByRole("button", { name: "Open Sage in Orca" }).waitFor();
    assert.equal(await button("Copy the path").count(), 0);
    now = {
      text: `<b id="html">Bold</b> ![Plan](https://example.com/a.png)\n\n${"word ".repeat(wordLimit)}`,
      version: "5".repeat(64),
    };
    await open();
    await panel.getByText(`${countWords(now.text)} words in`).waitFor();
    assert.equal(await page.locator("#html, .design-text img").count(), 0);
    await text.getByText("[Image: Plan]").waitFor();
    await approve.click({ trial: true });
    await views("long");
    console.log("a click approves only the version on screen");

    // Each refresh reads the design once, however often the page asks if it ended, and
    // nothing reads one that was stopped.
    const readsOf = async (refreshes) => {
      await open();
      await text.first().waitFor({ state: "attached" });
      const before = reads;
      for (let n = 0; n < refreshes; n++) {
        refreshed += 10_000;
        for (let poll = 0; poll < 4; poll++) {
          let answered = false;
          const answer = page
            .waitForResponse(/\/api\/page\/overview/)
            .then((response) => response.finished())
            .then(() => (answered = true));
          const asked = polls;
          // The clock stands still for the answer, so its age stays right.
          while (polls === asked && !answered) await page.clock.runFor(100);
          await answer;
        }
      }
      return reads - before;
    };
    now = { text: "First version", version: versions.first };
    refreshed = (await page.evaluate(() => Date.now())) - 10_000;
    const read3 = await readsOf(3);
    assert(read3 >= 2 && read3 <= 4, `${read3} reads in 3 refreshes`);
    const review = state;
    state = { kind: "stopped", at: new Date().toISOString() };
    assert.equal(await readsOf(3), 0);
    state = review;
    refreshed = 0;

    // What the owner must know comes before the button.
    const blocked = "The designer also changed src/app.ts. Undo this first.";
    const note = "Cook changed since you started the design.";
    detail = { blocked, notes: [note] };
    now = { text: "First version", version: versions.first };
    await open();
    await panel.getByText(blocked).waitFor();
    await panel.getByText(note).waitFor();
    assert(await approve.isDisabled());
    await views("blocked");
    detail = {};
    // Ducky can lose the file for a moment.
    failing = true;
    await refresh();
    await panel.getByText("Git is silent.").waitFor();
    await text.getByText("First version").waitFor();
    failing = false;
    await panel.getByRole("button", { name: "Try again" }).click();
    await panel.getByText("Git is silent.").waitFor({ state: "detached" });

    // Paseo has no command for a file, and another device has no path.
    orchestrator = "paseo";
    await open();
    await panel.getByRole("link", { name: "Open Sage in Paseo" }).waitFor();
    await button("Copy the path").waitFor();
    assert.equal(await panel.getByText("in Orca").count(), 0);
    await views("paseo");
    const device = await pairedDevice(page, base);
    await open(device);
    await button("Copy the text").waitFor();
    await panel.getByRole("link", { name: "Open Sage in Paseo" }).waitFor();
    assert.equal(await button("Copy the path").count(), 0);
    orchestrator = "orca";
    await open(device);
    await button("Copy the text").waitFor();
    assert.equal(await panel.getByText(/^Open/).count(), 0);
    await approve.click({ trial: true });

    // Without a file, the builder can still start.
    const reason = "The designer ended without a file.";
    state = { kind: "missing", reason };
    now = undefined;
    await open();
    await panel.getByText(reason).waitFor();
    assert.equal(await approve.count(), 0);
    assert.equal(await button("Copy the text").count(), 0);
    await panel.getByRole("button", { name: "Open Sage in Orca" }).waitFor();
    await button("Stop here").waitFor();
    await views("missing");
    await button("Start Cook without a design").click();
    await panel.getByText("Started without a design").waitFor();
    assert.deepEqual(sent.at(-1), { type: "skip", id: shown().id });

    // A tool that does not answer is no proof that the designer ended.
    state = { kind: "working", unread: true, note: "Ducky cannot check Orca." };
    await open();
    await panel.getByText("Ducky cannot check Orca.").waitFor();
    assert.equal(await approve.count(), 0);
    await views("unread");

    // A change after the approval needs another click, and starts nobody.
    const at = new Date().toISOString();
    const approved = { text: "First version", version: versions.first, at };
    detail = { approved };
    state = { kind: "approved", at, changed: true };
    now = { text: "Later version", version: versions.second };
    await open();
    await panel.getByText("The file changed after you approved it.").waitFor();
    await text.getByText("Later version").waitFor();
    await panel.getByText("Cook is not told about it.").waitFor();
    await views("changed-after");
    detail = { approved, blocked: "The designer is working." };
    await open();
    await panel.getByText("The designer is working.").waitFor();
    assert(await button("Approve this version").isDisabled());
    detail = { approved };
    await open();
    // It is disabled until the page has the text.
    await button("Approve this version").click({ trial: true });
    await button("Approve this version").focus();
    await sends(page, "/api/page/change-design", () =>
      page.keyboard.press("Enter"),
    );
    await button("Approve this version").waitFor({ state: "detached" });
    assert.equal(sent.at(-1).version, versions.second);
    // The copy stays once the worktree is gone.
    now = undefined;
    detail = { approved, file: undefined };
    await open();
    await panel.getByText("Read the approved design").click();
    await text.getByText("First version").waitFor();
    assert.equal(await button("Open the file in Orca").count(), 0);
    await useTheme(page, "light");
    await shot("copy-light");
    // A later design does not hide the approved one, and a failure looks like one.
    detail = { approved: { ...approved, earlier: true } };
    state = {
      kind: "review",
      version: versions.second,
      words: 2,
      failed: true,
    };
    now = { text: "Half a version", version: versions.second };
    await open();
    await panel.getByText("Design failed").waitFor();
    await panel.getByText("Its run failed, so this design may not").waitFor();
    await panel.getByText("Read the design you approved before").click();
    await text.getByText("First version").waitFor();
    await views("failed");
    console.log("a missing or later file never starts a builder by itself");

    // Without a bot for a second opinion, the form offers to create one.
    const askFor = button("Ask for a second opinion");
    detail = {};
    state = { kind: "review", version: versions.first, words: 2 };
    now = { text: "First version", version: versions.first };
    await open();
    await askFor.click();
    await dialog
      .getByText("This needs a Challenger, and this project has none.")
      .waitFor();
    assert(await button("Start agent").isDisabled());
    await views("ask-no-bot");
    await button("Create a bot").click();
    assert.deepEqual(
      await dialog
        .getByRole("combobox", { name: "Kind", exact: true })
        .locator("option")
        .allInnerTexts(),
      ["Challenger"],
    );
    await button("Cancel").click();
    await button("Cancel").click();
    // They share a worktree, so another tool starts nothing.
    const critic = bot("p1", "Critic", { kind: "challenger", picture: "dog" });
    synthetic.bots = [cook, sage, critic];
    synthetic.sources[0].orchestrators = ["paseo", "orca"];
    await open();
    await askFor.click();
    await dialog.getByText("Sage uses Orca and Critic uses Paseo.").waitFor();
    await dialog.getByText("Change the tool in Details.").waitFor();
    assert(await button("Start Critic").isDisabled());
    await views("ask-two-tools");
    await dialog
      .getByRole("combobox", { name: "Orchestrator" })
      .selectOption("orca");
    // The request has the version on screen, and a retry has the same ID.
    refused = "Another agent is working in this worktree.";
    await button("Start Critic").click();
    await noteIn(dialog).getByText(refused).waitFor();
    refused = undefined;
    // The form comes back with the same request.
    await tryAgain(page);
    await button("Start Critic").click();
    await said(page, "Second opinion started");
    const [first, second] = sent.slice(-2);
    assert.deepEqual(first, second);
    assert.equal(first.type, "challenge");
    assert.equal(first.id, shown().id);
    const { request } = first;
    assert.deepEqual(request.design, {
      kind: "challenge",
      version: versions.first,
    });
    assert.equal(request.profile, "challenger");
    assert.equal(request.orchestrator, "orca");
    assert.equal(request.taskId, task.id);
    assert.equal(request.includeRelated, false);
    for (const name of ["worktreeId", "prNumber", "workflow", "comments"])
      assert(!(name in request), name);

    // Another project does not list the task. The design still leads to the form.
    synthetic.tasks = [];
    await page.goto("about:blank");
    await page.goto(`${base}/#open/Design%3A${shown().id}`);
    await openLine(dialog, "Design");
    await askFor.click();
    await dialog.getByRole("heading", { name: task.title }).waitFor();
    await dialog.getByText("Second opinion about its design").waitFor();
    await button("Cancel").click();
    await askFor.waitFor();
    synthetic.tasks = [task];

    // While the teammate works, or may work, nothing can be approved.
    const by = { agentId: "sample1", botId: critic.id, orchestrator };
    const about = { id: crypto.randomUUID(), version: versions.first, by };
    const heardIn = panel.getByRole("region", { name: "Second opinion" });
    opinion = { ...about, state: { kind: "working" } };
    detail = { blocked: "Critic gives a second opinion." };
    await open();
    await heardIn.getByText("You cannot approve the design while").waitFor();
    assert.equal(await approve.count(), 0);
    assert.equal(await askFor.count(), 0);
    await button("Stop Critic").click({ trial: true });
    await button("Open Critic in Orca").click({ trial: true });
    await views("opinion-working");
    const silent = "Ducky cannot check Orca.";
    opinion.state = { kind: "working", unread: true, note: silent };
    await open();
    await panel.getByText(silent).waitFor();
    await heardIn.getByText("Ducky cannot check Critic now.").waitFor();
    assert.equal(await approve.count(), 0);
    // A teammate that failed does not stop the owner.
    detail = {};
    opinion.state = {
      kind: "missing",
      reason: "The run of Critic failed.",
      failed: true,
    };
    await open();
    await heardIn.getByText("The run of Critic failed.").waitFor();
    await approve.click({ trial: true });
    await askFor.click({ trial: true });
    await views("opinion-failed");
    // Without its designer, the opinion can still be copied.
    const heard = {
      text: "1. **It loses data.** Keep the old file.",
      version: "a".repeat(64),
      message: "Read the opinion in `specs/synthetic-task-opinion.md`.",
    };
    const unsendable = "Sage is not in Orca any more.";
    opinion.state = { kind: "ready", failed: true };
    detail = { opinion: { ...heard, unsendable } };
    await open();
    await heardIn.getByText("It loses data.").waitFor();
    await heardIn.getByText("so this opinion may not be complete").waitFor();
    await heardIn.getByText(unsendable).waitFor();
    await button("Copy the opinion").click({ trial: true });
    assert.equal(await button("Send to Sage").count(), 0);
    await approve.click({ trial: true });
    // The teammate failed, so the owner can ask again.
    await askFor.click({ trial: true });
    await views("opinion-unsendable");
    // A refusal is beside the button, and the same opinion keeps its ID.
    opinion.state = { kind: "ready" };
    detail = { opinion: heard };
    await open();
    await button("Send to Sage").click();
    assert.equal(await askFor.count(), 0);
    refused = "Sage is working. Nothing was sent.";
    const send = button("Send");
    await send.click();
    await noteIn(dialog).getByText(refused).waitFor();
    refused = undefined;
    await tryAgain(page);
    await button("Send to Sage").click();
    await send.click();
    await said(page, "Sent to Sage");
    const [tried, again] = sent.slice(-2);
    assert.deepEqual(tried, again);
    assert.deepEqual(tried, {
      ...{ type: "send", id: shown().id, requestId: tried.requestId },
      ...{ version: heard.version, message: heard.message },
    });
    // Another text needs another look before it is sent.
    detail = { opinion: { ...heard, text: "Later", version: "b".repeat(64) } };
    await refresh();
    await heardIn.getByText("Later").waitFor();
    assert.equal(await send.count(), 0);

    // It stays readable after the approval, and says when it was about another version.
    const kept = { text: "Second version", version: versions.second, at };
    state = { kind: "approved", at };
    detail = { opinion: heard, approved: kept };
    synthetic.assignments = [
      {
        ...{ requestId: crypto.randomUUID(), projectId, status: "started" },
        ...{ profile: "architecture-reviewer", provider: "codex" },
        ...{ orchestrator, createdAt: at },
        approved: { design: shown().id, unread: true },
      },
    ];
    await open();
    await heardIn.getByText("earlier version of the design").waitFor();
    await heardIn.getByText("Read the second opinion").click();
    await heardIn.getByText("It loses data.").waitFor();
    assert.equal(await button("Send to Sage").count(), 0);
    // A review that could not read the design did not check it.
    const unread = panel.getByText("so the design was not checked.");
    await unread.waitFor();
    await views("not-checked");
    synthetic.assignments.push({
      ...synthetic.assignments[0],
      ...{ requestId: crypto.randomUUID(), approved: { design: shown().id } },
      createdAt: new Date(Date.parse(at) + 60_000).toISOString(),
    });
    await open();
    await heardIn.waitFor();
    assert.equal(await unread.count(), 0);
    console.log("an opinion never approves, starts or sends by itself");
  },
);
