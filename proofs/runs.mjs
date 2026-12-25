import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerOverview } from "./lib/server.mjs";

// A run outside any project: its form, its defaults, its start and its panel.
await proveDemo(async (demo) => {
  const { page, dialog, button, shot } = demo;
  const { profile, provider, model, reasoning } = demo;
  await button("New run").click();
  await profile.selectOption("architect");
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
  await button("New run").click();
  assert.equal(await profile.inputValue(), "auto");
  assert.equal(await provider.inputValue(), "codex");
  await profile.selectOption("architect");
  assert.equal(await provider.inputValue(), "claude");
  assert.equal(await model.inputValue(), "demo-claude");
  assert.equal(await reasoning.inputValue(), "medium");
  await button("Reset defaults").click();
  assert.equal(await provider.inputValue(), "codex");
  assert.equal(await model.inputValue(), "");
  await page.getByRole("textbox").fill("Review new settings");
  await button("Start run").click();
  await page.getByText("Review new settings", { exact: true }).first().click();
  await page.getByRole("dialog").waitFor();
  await shot("inspect");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await page.getByRole("textbox").fill("Review new settings");
  await page
    .getByRole("dialog")
    .getByText("Review new settings", { exact: true })
    .waitFor();
  await page.keyboard.press("Escape");
  await button("Attention").click();
  await page.getByRole("heading", { name: /^Working/ }).waitFor();
  await page.locator(".board").getByText("To read").first().waitFor();
  await shot("board");
  await page.getByRole("main").getByText("CI failed").click();
  await dialog.getByText("Linked work").waitFor();
  await dialog.getByText("UI tests").waitFor();
  await shot("checks");
  await page.keyboard.press("Escape");
  await button("Crashes").click();
  await page.getByRole("main").getByText("WebView.onTouchEvent").click();
  await button("Investigate with dstack").click();
  assert.match(
    await dialog.getByRole("textbox").inputValue(),
    /android-vitals/,
  );
  await page.keyboard.press("Escape");
});

// Outside the demo: no answer at first, then a report, a stop and a run.
await prove(async (tools) => {
  const { page, base, requests, map, dialog, button, model, reasoning } = tools;
  await page.goto(base);
  await page.getByRole("alert").waitFor();
  assert(requests.some((r) => r.endsWith("/api/snapshot")));
  const synthetic = await answerOverview(page);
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
  await page.keyboard.press("Escape");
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
  await button("My tasks").click();
  assert.equal(await map.getByText("Linked only").count(), 0);
  await map.getByText("Synthetic task").click();
  await button("Run with dstack").click();
  await model.selectOption("sample-model");
  await reasoning.selectOption("low");
  const globalPrompt = await dialog.locator("pre").textContent();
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
