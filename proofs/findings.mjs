import assert from "node:assert/strict";
import { withServices } from "../shared/services.ts";
import { prove, proveDemo } from "./lib/demo.mjs";
import { noteIn } from "./lib/clicks.mjs";
import { later } from "./lib/page.mjs";
import { withToken } from "./lib/server.mjs";

// The robot comments of a pull request go to its author with one click, and the task
// says what became of them.

// Takes the same view in both themes, wide and on two phones.
function viewsOf({ page, dialog, map, shot, wide, fits }) {
  return async (name) => {
    for (const theme of ["dark", "light"]) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      for (const width of [undefined, 390, 320]) {
        if (width) await page.setViewportSize({ width, height: 844 });
        const area = (await dialog.count()) ? dialog : map;
        assert(await fits(area), `${name} at ${width}`);
        const block = dialog.locator(".findings").first();
        if (await block.count()) {
          assert(await fits(block), `${name} at ${width}`);
          await block.scrollIntoViewIfNeeded();
        }
        await shot([name, width, theme].filter(Boolean).join("-"));
      }
      await wide();
    }
  };
}

await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, openLine } = demo;
  const views = viewsOf(demo);
  const block = dialog.locator(".findings");
  const send = button("Send to #11 · Write the code");

  // The author of this one is working, so a new agent is offered instead.
  await page.goto(base + "/?demo#projects/browser/tasks/1000");
  await openLine("Review comments");
  await block.getByText(/#8431: 2 robot comments are not resolved/).waitFor();
  await block.getByText("It is working.").waitFor();
  assert.equal(
    await dialog.getByRole("button", { name: /^Send to/ }).count(),
    0,
  );
  await views("author-working");
  await block.getByRole("button", { name: "Start another agent" }).click();
  await dialog
    .getByText("Browser · #8431 · Address feedback", { exact: true })
    .waitFor();
  await button("Cancel").click();

  // The panel of the pull request and the one of its task say the same.
  await page.goto(base + "/?demo&again");
  await button("Pull requests").click();
  await map.locator(".pull").filter({ hasText: "notes #17" }).click();
  await block.getByText("notes #17: 2 robot comments are not").waitFor();
  await send.waitFor();
  await dialog.getByText("Address feedback", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await demo.openTask("Search inside a note");
  await openLine("Review comments");
  await send.waitFor();
  await page.goto(base + "/?demo#projects/notes/tasks/example%2Fnotes%2311");
  await openLine("Review comments");
  await send.waitFor();
  await block
    .getByText(/can push to this pull request, answer the robot comments and/)
    .waitFor();
  await button("Address feedback").waitFor();
  await views("offer");
  assert(!(await block.locator("pre").isVisible()));
  await block.getByText(/^Message/).click();
  const message = await block.locator("pre").innerText();
  assert.match(message, /pull\/17 at a{40}[\s\S]*these IDs: 601, 602\./);
  await views("message");

  await send.click();
  await page.getByText("Demo · Findings sent").waitFor();
  await block.getByText("Fixing the findings", { exact: true }).waitFor();
  assert.equal(await send.count(), 0);
  await views("working");
  await later(
    block.getByText("1 resolved, 1 answered and open, 0 without an answer"),
    { within: 8000 },
  );
  await block.getByText(/#17: 1 robot comment is not resolved/).waitFor();
  // The one that is left can be sent again.
  await send.waitFor();
  await views("done");
});

const id = "11111111-1111-4111-8111-111111111111";
const requestId = (n) =>
  `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`;

await prove(async (tools) => {
  const { page, base, map, dialog, button, shot } = tools;
  const views = viewsOf(tools);
  const block = dialog.locator(".findings");
  const pr = {
    number: 7,
    title: "Sample change",
    url: "https://github.com/example/app/pull/7",
    branch: "topic",
    baseRefName: "main",
    headRefOid: "a".repeat(40),
    isCrossRepository: false,
    taskId: "42",
    review: "pending",
    unresolved: 3,
  };
  const author = {
    id: "author",
    orchestrator: "orca",
    canStop: false,
    canOpen: true,
    title:
      "Keep the answers of every reader in the order in which they were written, also-after-a-restart-of-the-application-on-a-small-phone",
    provider: "codex",
    status: "idle",
    updatedAt: new Date().toISOString(),
    branch: "topic",
    workspace: { id: "/work/topic", name: "Topic" },
  };
  let finding = { url: pr.url, open: [501, 502, 503], requestId: requestId(1) };
  let written = { id: "author" };
  let outage;
  const launches = [];
  const answers = [];
  const snapshot = () => ({
    agents: [author],
    tasks: [
      {
        id: "42",
        title: "Sample task",
        url: "",
        projects: [{ id: "7", name: "Backlog" }],
      },
    ],
    prs: [pr],
    findings: [finding],
    projects: [
      withServices({
        id,
        name: "Backlog",
        repository: "example/app",
        sourceId: "/work/app",
        workspaceId: "/work/app",
        workspaceName: "Base",
        tasks: { tracker: "asana", kind: "project", id: "7" },
        outage,
      }),
    ],
    sources: [],
    errors: {},
  });
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname, search } = new URL(request.url());
    if (pathname === "/api/page/launch") {
      assert.equal(request.headers()["x-ducky-token"], "example");
      launches.push(request.postDataJSON());
      return answers.shift()(route);
    }
    if (pathname === "/api/page/author") {
      assert.equal(search, `?id=${id}&pr=7`);
      return written
        ? route.fulfill({ json: written })
        : route.fulfill({ status: 502, json: { error: "Proof" } });
    }
    return ["/api/page/overview", "/api/page/project"].includes(pathname)
      ? route.fulfill({ json: snapshot(), headers: withToken })
      : route.fulfill({ status: 404, json: { error: "Proof" } });
  });
  const refresh = async (change) => {
    finding = {
      ...finding,
      sent: undefined,
      reviewing: undefined,
      fixing: undefined,
      ...change,
    };
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await button("Refresh").click();
    await openTask();
  };
  const openTask = async () => {
    await tools.openTask("Sample task");
    await tools.openLine("Review comments");
  };
  const send = dialog.getByRole("button", { name: /^Send to/ });
  await page.goto(base + "/");

  // One click sends the message that the page shows, and nothing else.
  await openTask();
  await block.getByText("#7: 3 robot comments are not resolved").waitFor();
  assert.equal(await send.innerText(), "Send to " + author.title);
  await block.getByText("Orca may use its active account.").waitFor();
  await views("long-title");
  await block.getByText(/^Message/).click();
  const shown = await block.locator("pre").innerText();
  assert.equal(launches.length, 0);
  answers.push((route) =>
    route.fulfill({
      status: 409,
      json: {
        error:
          "The pull request has a new commit. Nothing was sent. Look at the pull request again before you send them.",
      },
    }),
  );
  await send.click();
  await noteIn(dialog)
    .getByText("has a new commit. Nothing was sent.")
    .waitFor();
  await shot("new-commit");
  assert.deepEqual(launches, [
    {
      requestId: requestId(1),
      orchestrator: "orca",
      projectId: id,
      existingAgentId: "author",
      profile: "findings-fixer",
      provider: "codex",
      prNumber: 7,
      revision: pr.headRefOid,
      instructions: "",
      prompt: shown,
    },
  ]);

  // Two clicks before the answer.
  const held = Promise.withResolvers();
  answers.push(async (route) => {
    await held.promise;
    finding = {
      ...finding,
      requestId: requestId(2),
      sent: { state: "working", agentId: "author" },
    };
    return route.fulfill({
      json: { assignment: { status: "started", orchestrator: "orca" } },
    });
  });
  await send.evaluate((el) => {
    el.click();
    el.click();
  });
  await dialog.getByText("Sending…").first().waitFor();
  assert.equal(await send.getAttribute("aria-disabled"), "true");
  held.resolve();
  await page
    .locator(".toast")
    .getByText("Findings sent", { exact: true })
    .waitFor();
  await block.getByText("Fixing the findings", { exact: true }).waitFor();
  assert.equal(launches.length, 2);
  assert.equal(launches[1].requestId, requestId(1));
  assert.equal(await send.count(), 0);

  // Nobody answers, so the page cannot tell what became of it.
  await refresh({ requestId: requestId(3) });
  answers.push((route) => route.abort());
  await send.click();
  await noteIn(dialog).getByText("Not confirmed", { exact: true }).waitFor();
  assert.equal(launches.length, 3);

  // Not confirmed, so it is not offered again.
  await refresh({ sent: { state: "uncertain", agentId: "author" } });
  await block
    .getByText("Not confirmed. Check the agent in Orca before")
    .waitFor();
  assert.equal(await send.count(), 0);
  await views("uncertain");

  // More comments can come.
  await refresh({ reviewing: true });
  await block.getByText("A review is still running.").waitFor();
  assert.equal(await send.count(), 0);
  await views("reviewing");

  // Two agents must not push to one branch.
  await refresh({ fixing: true });
  await block.getByText("An agent is already fixing").waitFor();
  assert.equal(await send.count(), 0);
  await views("fixing");

  // The author cannot take them, or Ducky cannot tell.
  written = { reason: "Its worktree is on another branch." };
  await refresh({ requestId: requestId(4) });
  await block.getByText("Its worktree is on another branch.").waitFor();
  await block.getByRole("button", { name: "Start another agent" }).waitFor();
  assert.equal(await send.count(), 0);
  await views("no-author");
  written = undefined;
  await refresh({ requestId: requestId(5) });
  await block.getByText("Ducky could not check it.").waitFor();
  await block.getByRole("button", { name: "Start another agent" }).waitFor();

  // Nothing can start while the tool of the project is silent.
  outage = { reason: "Orca did not answer.", blocked: true };
  await refresh({ requestId: requestId(7) });
  const another = block.getByRole("button", { name: "Start another agent" });
  await another.and(page.locator(":disabled")).waitFor();
  written = { id: "author" };
  await refresh({ requestId: requestId(8) });
  await send.and(page.locator(":disabled")).waitFor();
  assert.equal(await send.getAttribute("title"), outage.reason);
  outage = undefined;

  // The agent did nothing, so the task needs the owner.
  const counts = { resolved: 0, answered: 0, unanswered: 3 };
  await refresh({
    requestId: requestId(6),
    sent: { state: "nothing", agentId: "author", ...counts },
  });
  await block.getByText("pushed nothing and answered nothing").waitFor();
  await send.waitFor();
  await views("nothing");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await page.goto(base + "/#projects/" + id);
  await map.getByRole("button", { name: /^Board/ }).click();
  await map
    .getByRole("button")
    .filter({ hasText: "Findings not handled" })
    .filter({ hasText: "Sample task" })
    .waitFor();
  await views("attention");

  // Every comment is resolved, and nothing is left to send.
  await openTask();
  await refresh({
    open: [],
    sent: {
      ...{ state: "done", agentId: "author" },
      ...{ resolved: 3, answered: 0, unanswered: 0 },
    },
  });
  await block.getByText("3 resolved, 0 answered and open, 0 without").waitFor();
  await block.getByText("every robot comment is resolved").waitFor();
  assert.equal(await send.count(), 0);
  assert.equal(launches.length, 3);
});
