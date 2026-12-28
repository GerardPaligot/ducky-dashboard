import assert from "node:assert/strict";
import { withServices } from "../shared/services.ts";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerOverview } from "./lib/server.mjs";

// A run outside any project: its form, its defaults, its start and its panel.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, investigate } = demo;
  const { provider, model, reasoning, adjust } = demo;
  const use = (name) =>
    dialog
      .getByRole("group", { name: "What does the agent do?" })
      .getByRole("radio", { name: new RegExp("^" + name) });
  await investigate();
  assert.match(
    await dialog.getByRole("textbox").inputValue(),
    /android-vitals/,
  );
  await use("Write the design").check();
  await adjust();
  await model.selectOption("demo-codex");
  await reasoning.selectOption("high");
  await model.selectOption("demo-fast");
  assert(await reasoning.isDisabled());
  assert.equal(await reasoning.inputValue(), "");
  await provider.selectOption("claude");
  assert.equal(await model.inputValue(), "");
  await model.selectOption("demo-claude");
  await reasoning.selectOption("medium");
  await button("Save defaults").click();
  await shot("global-launch");
  await page.reload();
  await investigate();
  assert(await use("Write the code").isChecked());
  await adjust();
  assert.equal(await provider.inputValue(), "codex");
  await use("Write the design").check();
  assert.equal(await provider.inputValue(), "claude");
  assert.equal(await model.inputValue(), "demo-claude");
  assert.equal(await reasoning.inputValue(), "medium");
  await button("Reset defaults").click();
  assert.equal(await provider.inputValue(), "codex");
  assert.equal(await model.inputValue(), "");
  await page.getByRole("textbox").fill("Review new settings");
  await button("Start run").click();
  await dialog.waitFor({ state: "hidden" });
  // Without a bot and a task, only what it does names it.
  await page.getByText("Write the design", { exact: true }).first().click();
  await dialog.waitFor();
  await shot("inspect");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await page.getByRole("textbox").fill("Write the design");
  await page
    .getByRole("dialog")
    .getByText("Write the design", { exact: true })
    .waitFor();
  await page.keyboard.press("Escape");
  // It belongs to no project, so the home page has it with the other agents.
  await map
    .locator(".session")
    .filter({ hasText: "Write the design" })
    .getByText("Working", { exact: true })
    .waitFor();
  await button("Pull requests").click();
  await map.locator(".pull").filter({ hasText: "#8431" }).click();
  await dialog.getByText("Linked work").waitFor();
  await dialog.getByText("UI tests").waitFor();
  await shot("checks");
  await page.keyboard.press("Escape");
});

// Outside the demo: no answer at first, then a report, a stop and a run.
await prove(async (tools) => {
  const { page, base, requests, map, dialog, button } = tools;
  const { model, reasoning, adjust, readPrompt } = tools;
  await page.goto(base);
  await page.getByRole("alert").waitFor();
  assert(requests.some((r) => r.endsWith("/api/snapshot")));
  const synthetic = await answerOverview(page);
  synthetic.projects = [
    withServices(
      {
        ...{ id: "crashing", name: "Example", repository: "example/app" },
        ...{ sourceId: "p1", workspaceId: "p1", workspaceName: "Base" },
        tasks: { tracker: "github" },
      },
      { crashes: { app: "com.example.app" } },
    ),
  ];
  const mutations = [];
  await page.route("**/api/**", (route) => {
    const req = route.request();
    if (req.url().includes("/api/trace?"))
      return route.fulfill({ json: { trace: "Sample text" } });
    if (req.url().endsWith("/api/action") && req.method() === "POST") {
      mutations.push([req.headers()["x-ducky-token"], req.postDataJSON()]);
      return route.fulfill({ json: { id: "example" } });
    }
    return route.fallback();
  });
  await page.reload();
  await map.getByText(/Source notices/).waitFor();
  await map.getByText("Crash sample").click();
  await button("Sample report").click();
  await dialog.getByText("Sample text").waitFor();
  // The agent starts in the project that has this app.
  await dialog.getByText(/^Example · CRASH/).waitFor();
  await button("Investigate with dstack").click();
  await dialog.getByText("Example · Play Console").waitFor();
  await button("Start run").click();
  await page.getByRole("heading", { name: "Overview", exact: true }).waitFor();
  const [[, crash]] = mutations.splice(0);
  assert.equal(crash.projectId, "crashing");
  assert.equal(crash.taskId, undefined);
  await map.getByText("Test session").click();
  assert.equal(await dialog.getByRole("textbox").count(), 0);
  assert.equal(
    await dialog
      .getByRole("link", { name: "Open in Paseo" })
      .getAttribute("href"),
    "paseo://h/local/agent/sample1",
  );
  await button("Stop").click();
  assert.equal(mutations.length, 0);
  await button("Confirm stop").click();
  await tools.openTask("Synthetic task");
  await tools.openMore();
  await tools.newAgent.click();
  await adjust();
  await model.selectOption("sample-model");
  await reasoning.selectOption("low");
  const globalPrompt = await readPrompt();
  assert.match(globalPrompt, /\$dstack:auto[\s\S]*Asana task 123/);
  await button("Start run").click();
  await page.getByRole("heading", { name: "Overview", exact: true }).waitFor();
  assert.deepEqual(mutations, [
    ["example", { type: "stop", id: "sample1" }],
    [
      "example",
      {
        type: "start",
        taskId: "123",
        orchestrator: "paseo",
        account: "one",
        requestId: mutations[1][1].requestId,
        instructions: "",
        provider: "codex",
        profile: "auto",
        model: "sample-model",
        reasoning: "low",
        prompt: globalPrompt,
      },
    ],
  ]);
});
