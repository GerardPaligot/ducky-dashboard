import assert from "node:assert/strict";
import { sends } from "./lib/clicks.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerOverview } from "./lib/server.mjs";

// A run outside any project: its form, its defaults, its start and its panel.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, runOutside } = demo;
  const { provider, model, reasoning, adjust } = demo;
  const use = (name) =>
    dialog
      .getByRole("group", { name: "What does the agent do?" })
      .getByRole("radio", { name: new RegExp("^" + name) });
  await runOutside();
  // The service gives these words, so the form can open before them.
  await page.waitForFunction(() =>
    document
      .querySelector('[role="dialog"] textarea')
      .value.includes("/pull/8421"),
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
  await runOutside();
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

// Outside the demo: no answer at first, then a stop and a run.
await prove(async (tools) => {
  const { page, base, requests, map, dialog, button } = tools;
  const { model, reasoning, adjust, readPrompt } = tools;
  await page.goto(base);
  await page.getByRole("alert").waitFor();
  assert(requests.some((r) => r.endsWith("/api/page/overview")));
  await answerOverview(page);
  const mutations = [];
  await page.route("**/api/**", (route) => {
    const req = route.request();
    if (req.url().endsWith("/api/page/act") && req.method() === "POST") {
      mutations.push([req.headers()["x-ducky-token"], req.postDataJSON()]);
      return route.fulfill({ json: { id: "example" } });
    }
    return route.fallback();
  });
  await page.reload();
  await map.getByText(/Source notices/).waitFor();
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
  assert.match(globalPrompt, /^Implement the task[\s\S]*Asana task 123/);
  await sends(page, "/api/page/act", () => button("Start run").click());
  await page.getByRole("heading", { name: "Overview", exact: true }).waitFor();
  assert.deepEqual(mutations, [
    ["example", { type: "stop", id: "sample1" }],
    [
      "example",
      {
        type: "start",
        taskId: "123",
        sourceId: "p1",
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

// The project of a run whose task belongs to none.
await prove(async (tools) => {
  const { page, base, map, dialog, button, narrow, fits, shot } = tools;
  const synthetic = await answerOverview(page);
  const [android] = synthetic.sources;
  const asked = [];
  const sent = [];
  await page.route("**/api/**", (route) => {
    const req = route.request();
    if (req.url().includes("/api/page/accounts?"))
      asked.push(new URL(req.url()).searchParams.get("project"));
    if (!req.url().endsWith("/api/page/act")) return route.fallback();
    sent.push(req.postDataJSON());
    return route.fulfill({ json: { id: "example" } });
  });
  const project = dialog.getByRole("combobox", { name: /^Project/ });
  const chosen = () => project.locator("option:checked").innerText();
  const open = async () => {
    await page.goto(base);
    await tools.openTask("Synthetic task");
    await tools.openMore();
    await tools.newAgent.click();
    await project.waitFor();
  };
  // Only one project needs no choice.
  await open();
  assert.equal(await chosen(), "Android");
  await button("Start run").click({ trial: true });

  synthetic.sources = [
    android,
    { ...android, id: "p2", name: "Tools", orchestrators: ["orca"] },
  ];
  await open();
  assert.equal(await chosen(), "Choose a project");
  assert(await button("Start run").isDisabled());
  await dialog.getByText("Choose a project.", { exact: true }).waitFor();
  await shot("project-choice");
  const text = dialog.getByRole("textbox").first();
  // Nothing to wait for before the choice.
  const details = dialog.locator(".launch-details");
  await details.locator("summary").click();
  await details.getByText(/^Choose a project to see/).waitFor();
  assert.equal(await dialog.getByText(/Loading|is not available/).count(), 0);
  assert.equal(await tools.provider.count(), 0);
  await shot("project-details");
  const use = dialog.getByRole("radio", { name: /^Find a cause/ });
  await use.check();
  await text.fill("Keep these words");
  asked.length = 0;
  await project.selectOption("Android");
  // What the owner wrote stays, and so does the place on the page.
  assert.equal(await text.inputValue(), "Keep these words");
  assert(await use.isChecked());
  assert(await project.evaluate((el) => el === document.activeElement));
  await narrow();
  assert(await fits(dialog));
  await shot("project-phone");
  await sends(page, "/api/page/act", () => button("Start run").click());
  await map.waitFor();
  await dialog.waitFor({ state: "hidden" });
  assert(asked.length && asked.every((id) => id === "p1"));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].sourceId, "p1");
  assert.match(sent[0].prompt, /Keep these words/);
  assert.equal(sent[0].profile, "investigator");

  // An outage gives its own reason.
  const reason = "Its folder is not there.";
  synthetic.sources[1].orchestrators = [];
  synthetic.sources[1].outage = { reason, blocked: true };
  await open();
  await project.selectOption("Tools");
  await dialog.locator(".launch-actions").getByText(reason).waitFor();
  assert(await button("Start run").isDisabled());
});
