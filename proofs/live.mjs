import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { showFailure } from "./lib/app.mjs";
import { openDetails, readPrompt } from "./lib/bots.mjs";
import { tools } from "./lib/page.mjs";
import { projectCards } from "../shared/state/projects.ts";

// Reads the owner's running copy, only when the owner asks. It sends nothing but GET.
if (process.env.DUCKY_LIVE_READ !== "1") {
  console.log("Skipped. Set DUCKY_LIVE_READ=1 to read the running copy.");
  process.exit();
}
const base = process.env.DUCKY_URL ?? "http://127.0.0.1:4179";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const failures = [];
  const nativeLink = (scope) =>
    scope.getByRole("link", { name: "Open in Paseo" });
  const live = await browser.newPage();
  const { newAgent, openMore } = tools(live);
  live.on("pageerror", () => failures.push("Live render failed"));
  await live.route("**/*", (route) => {
    const req = route.request();
    return req.method() === "GET" && new URL(req.url()).origin === base
      ? route.continue()
      : route.abort();
  });
  const snapshot = live.waitForResponse(
    (r) => r.url() === base + "/api/page/overview",
    { timeout: 90000 },
  );
  await live.goto(base);
  const response = await snapshot;
  assert.equal(response.status(), 200);
  const initialData = await response.json();
  if (initialData.agents.some((a) => a.url?.startsWith("paseo://"))) {
    const session = nativeLink(live.getByRole("main"));
    await session.first().waitFor();
    const url = await session.first().getAttribute("href");
    assert(initialData.agents.some((a) => a.url === url));
    console.log("Live Paseo session link verified without opening the agent");
  }
  if (initialData.projects?.length) {
    const linked = initialData.projects[0];
    const calls = base + "/api/page/";
    const projectResponse = live.waitForResponse(
      calls + "project?id=" + linked.id,
      { timeout: 90000 },
    );
    await live.goto(base + "/#projects/" + linked.id);
    const projectData = await (await projectResponse).json();
    const task = projectData.tasks.find((t) => !t.linkedOnly);
    if (task) {
      const taskResponse = live.waitForResponse(
        calls + "task?" + new URLSearchParams({ id: linked.id, task: task.id }),
        { timeout: 90000 },
      );
      await live.goto(
        base +
          "/#projects/" +
          linked.id +
          "/tasks/" +
          encodeURIComponent(task.id),
      );
      const taskInfo = await taskResponse;
      assert.equal(taskInfo.status(), 200);
      const detail = await taskInfo.json();
      const panel = live.getByRole("dialog");
      await openMore();
      await newAgent.waitFor();
      assert.equal(await panel.locator("h2").first().textContent(), task.title);
      assert(!("description" in detail.task));
      const tracker = linked.tasks.tracker === "github" ? "GitHub" : "Asana";
      await panel.getByRole("link", { name: "Open " + tracker }).waitFor();
      const catalog = live
        .waitForResponse((r) => r.url().startsWith(base + "/api/page/models?"))
        .catch(() => undefined);
      await newAgent.click();
      const bots = panel
        .getByRole("group", { name: "Who takes this task?" })
        .getByRole("radio");
      await panel.locator(".launch-actions").waitFor();
      if (!(await bots.count()))
        console.log("No live bot to preview a launch with");
      else {
        await bots.first().check();
        await openDetails(panel);
        // The prompt names an issue by its address.
        const named = task.id.replace("#", "/issues/");
        assert((await readPrompt(panel)).includes(named));
        const modelResponse = await catalog;
        if (modelResponse?.ok()) {
          const models = await modelResponse.json();
          if (models.length) {
            const choice =
              models.find((m) => m.thinkingOptionIds.length) ?? models[0];
            await panel
              .getByRole("combobox", { name: "Model", exact: true })
              .selectOption(choice.id);
            const effort = panel.getByRole("combobox", {
              name: "Reasoning",
              exact: true,
            });
            assert.deepEqual(
              await effort
                .locator("option")
                .evaluateAll((options) => options.slice(1).map((o) => o.value)),
              choice.thinkingOptionIds,
            );
            console.log("Live model and reasoning choices matched via GET");
          } else console.log("No live models available");
        } else console.log("Live model lookup unavailable");
      }
      await panel.getByText("Cancel").click();
      await live.keyboard.press("Escape");
      await live
        .getByRole("main")
        .getByRole("button", { name: /^Board/ })
        .click();
      const board = live.locator(".board");
      assert.equal(
        await board.locator("footer button:not(.agent-link)").count(),
        0,
      );
      const firstCard = board.getByRole("button").first();
      if (await firstCard.count()) {
        await firstCard.click();
        await panel.waitFor();
        await live.keyboard.press("Escape");
        console.log("Live project card opened its panel via GET only");
      }
      console.log(
        "Live linked project, task link and launch preview verified via GET only",
      );
    } else console.log("No linked tasks available");
    await live.goto(base);
  } else console.log("No live linked project");
  if (!initialData.agents.length) {
    await live.getByRole("button", { name: "Projects", exact: true }).click();
    await live.getByRole("button", { name: "Add project" }).first().waitFor();
    assert.equal(
      await live.getByRole("button", { name: /^Actions for / }).count(),
      projectCards(initialData).length,
    );
    console.log("Projects checked. No visible agents to trace.");
  }
  assert.deepEqual(failures, []);
} catch (error) {
  await showFailure(browser, "live");
  throw error;
} finally {
  await browser.close();
}
