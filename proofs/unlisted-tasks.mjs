import assert from "node:assert/strict";
import { prove } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";

// The details of tasks that the list of their project does not hold.
const merged = "example/android#12";
const old = "example/android#3";
const issue = (id, title, more) => ({
  id,
  title,
  url: "https://github.com/" + id.replace("#", "/issues/"),
  ...more,
});

const proveOn = (size) =>
  prove(async (tools) => {
    const { page, base, map, rows, dialog, button, shot, fits } = tools;
    await tools[size]();
    const { synthetic, scoped, projectId } = await answerProject(page);
    synthetic.projects[0].tasks = { tracker: "github" };
    synthetic.errors = {};
    const beside = issue("example/android#14", "Synthetic linked task", {
      ...{ completed: false, linkedOnly: true },
    });
    const task = issue(merged, "Synthetic merged task", {
      completed: false,
      relations: {
        blockedBy: { tasks: [], unchecked: 0 },
        blocking: {
          tasks: [beside],
          unchecked: 0,
        },
      },
    });
    const other = issue("example/android#13", "Synthetic other task");
    const pull = {
      ...scoped.prs[0],
      taskIds: [merged],
      mine: true,
      ci: "passed",
      mergeState: "allowed",
    };
    const agent = (id, title, taskId) => ({
      ...scoped.agents[0],
      ...{ id, title, taskId, status: "idle", unread: false },
      taskLinks: [{ taskId, via: "agent" }],
    });
    synthetic.agents = [
      agent("author", "Author of the change", merged),
      agent("earlier", "Agent of the old task", old),
    ];
    Object.assign(scoped, {
      agents: synthetic.agents,
      tasks: [task, other, beside],
      prs: [pull],
    });
    const worktree = {
      id: "/work/author",
      title: task.title,
      project: "Android",
      sourceIds: ["p1"],
      main: false,
      branch: "topic",
      head: "c".repeat(40),
      group: "safe",
      reason: "task-complete",
      removable: true,
      kept: false,
      agents: [],
      taskIds: [merged],
      pulls: [pull.url.toLowerCase()],
    };
    const list = { worktrees: [worktree], errors: [] };
    await page.route("**/api/projects/*/worktrees", (route) =>
      route.fulfill({ json: list }),
    );
    // What Ducky answers for one task that it reads alone.
    const alone = new Map([
      [merged, () => ({ json: { task, prs: scoped.prs } })],
      [beside.id, () => ({ json: { task: beside, prs: [] } })],
      [
        old,
        () => ({
          json: { task: issue(old, "Old task", { completed: true }), prs: [] },
        }),
      ],
    ]);
    const asked = [];
    await page.route("**/api/page/task?*", (route) => {
      const id = new URL(route.request().url()).searchParams.get("task");
      asked.push(id);
      return route.fulfill(alone.get(id)());
    });
    await page.route("**/api/page/merge**", (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({
          json: {
            url: pull.url,
            number: pull.number,
            title: pull.title,
            head: pull.headRefOid,
            base: "develop",
            commits: 1,
            files: 1,
            closes: [{ id: merged, title: task.title }],
            methods: ["squash"],
            preferred: "squash",
            deletesBranch: false,
          },
        });
      // The issue leaves the open list, and the closed one does not have it yet.
      scoped.tasks = [other];
      scoped.prs = [];
      return route.fulfill({ json: { ok: true } });
    });
    const go = (id) =>
      page.goto(
        `${base}/#projects/${projectId}/tasks/tasks/${encodeURIComponent(id)}`,
      );
    const heading = (name) => dialog.getByRole("heading", { name });
    // The line under the title. The card can say the same word.
    const facts = dialog.locator(".task-facts");
    const inAgents = async (title) =>
      (await tools.openLine("Agents")).getByText(title).first().waitFor();
    const show = async (name) => {
      assert(await fits(dialog));
      await shot(name + "-" + size);
    };

    // From now on, the page notes each title that the details had.
    await go(merged);
    await heading(task.title).waitFor();
    await facts.getByText("Open", { exact: true }).waitFor();
    // A linked task that the list does not hold gets its own agent, not the one of the
    // task behind it.
    const linked = await tools.openLine("Linked tasks");
    await linked.getByRole("button", { name: /Synthetic linked task/ }).click();
    await heading("Synthetic linked task").waitFor();
    await button("Start").or(tools.newAgent).first().click();
    await button("Cancel").waitFor();
    await dialog.getByText("Synthetic linked task").first().waitFor();
    assert.equal(await dialog.getByText(task.title).count(), 0);
    await show("linked-start");
    await button("Cancel").click();
    await heading("Synthetic linked task").waitFor();
    await go(merged);
    await page.reload();
    await heading(task.title).waitFor();

    await dialog.getByRole("button", { name: /^Merge/ }).click();
    await button("Merge").waitFor();
    await page.evaluate(() => {
      window.titles = new Set();
      new MutationObserver(() => {
        const title = document.querySelector("[role=dialog] h2")?.textContent;
        window.titles.add(title ?? "nothing");
      }).observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    });
    const reread = page.waitForResponse((r) =>
      r.url().endsWith("/api/page/project?id=" + projectId),
    );
    await button("Merge").click();
    await reread;
    await heading(task.title).waitFor();
    await facts.getByText("Open", { exact: true }).waitFor();
    // Without a pull request, there is no line for them.
    await heading("Pull requests").waitFor({ state: "detached" });
    await inAgents("Author of the change");
    await show("merged-open");

    // GitHub closes the issue, still without listing it.
    task.completed = true;
    await page.clock.runFor(61000);
    await facts.getByText("Completed", { exact: true }).waitFor();
    await inAgents("Author of the change");
    await later(button("Remove its worktrees"));
    await show("merged-completed");
    const titles = await page.evaluate(() => [...window.titles]);
    assert.deepEqual(
      titles.filter((t) => t !== task.title && !t.startsWith("Merge ")),
      [],
    );

    await page.reload();
    await heading(task.title).waitFor();
    await facts.getByText("Completed", { exact: true }).waitFor();

    // An old one opens from its address, and the list keeps its size.
    await go(old);
    await heading("Old task").waitFor();
    await facts.getByText("Completed", { exact: true }).waitFor();
    await inAgents("Agent of the old task");
    await show("old");

    // It also gets a new agent.
    await tools.openMore();
    await tools.newAgent.click();
    await later(dialog.getByRole("radio", { name: /^Builder/ }));
    await dialog.getByRole("radio", { name: /^Builder/ }).check();
    assert.equal(await dialog.getByText(/not in the project/).count(), 0);
    await button("Start Builder").click({ trial: true });
    await show("old-start");
    await go(old);
    await page.reload();
    await heading("Old task").waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await map.getByText(other.title).first().waitFor();
    assert.equal(await rows.filter({ hasText: "Old task" }).count(), 0);

    // One that is gone, and one that nobody could read.
    const refuse = (status, error) => () => ({ status, json: { error } });
    const gone = "This issue is not on GitHub, or your account cannot see it.";
    alone.set("example/android#98", refuse(404, gone));
    await go("example/android#98");
    await heading("Task unavailable").waitFor();
    await dialog.getByText(gone).waitFor();
    // The page does not ask again, because each time costs a call to GitHub.
    await page.clock.runFor(200000);
    assert.equal(asked.filter((id) => id === "example/android#98").length, 1);
    await show("gone");
    await button("Back to the project").click();
    await dialog.waitFor({ state: "hidden" });
    assert.match(page.url(), new RegExp(`#projects/${projectId}/tasks$`));

    const unread =
      "Ducky could not read this task. GitHub did not answer in time.";
    alone.set("example/android#99", refuse(502, unread));
    await go("example/android#99");
    await heading("Could not read this task").waitFor();
    await dialog.getByText(unread).waitFor();
    assert.equal(await dialog.getByText(/unavailable|cannot see/).count(), 0);
    await show("unread");
  });

await Promise.all(["wide", "narrow"].map(proveOn));
console.log("a task stays on screen when its project does not list it");
