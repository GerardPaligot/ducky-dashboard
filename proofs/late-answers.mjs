import assert from "node:assert/strict";
import { prove } from "./lib/demo.mjs";
import { answerProject } from "./lib/server.mjs";

// An answer can come after its dialog closed, or after its item left the list.
await prove(async (tools) => {
  const { page, base, dialog, button, map, shot, pickBot } = tools;
  const { synthetic, projectId } = await answerProject(page);
  const project = "#projects/" + projectId;
  const request = {
    requestId: crypto.randomUUID(),
    projectId,
    taskId: "123",
    profile: "auto",
    orchestrator: "paseo",
    provider: "codex",
    instructions: "",
    prompt: "Sample prompt",
  };
  const plan = {
    id: request.requestId,
    title: "Sample plan",
    awaited: "Test session",
    condition: { type: "agent", id: "sample1" },
    request,
    createdAt: new Date().toISOString(),
    state: { kind: "waiting" },
  };
  const list = (plans) => (synthetic.plans = { paused: false, list: plans });
  // Holds the answer to a change until the proof releases it.
  async function hold(path, answer) {
    const asked = Promise.withResolvers();
    const held = Promise.withResolvers();
    await page.route("**" + path, async (route) => {
      asked.resolve();
      await held.promise;
      return route.fulfill(answer);
    });
    return { asked: asked.promise, release: held.resolve };
  }
  const leave = (address) =>
    page.evaluate((address) => (location.hash = address), address);
  const toast = page.locator(".toast");

  await page.goto(base + "/" + project);
  const launch = await hold("/api/launch", {
    json: { assignment: { status: "started", orchestrator: "paseo" } },
  });
  await map.getByText("Example task").first().click();
  await button("New agent").click();
  await pickBot("Builder");
  await button("Launch agent").click();
  await launch.asked;
  await leave("#local-projects");
  await dialog.waitFor({ state: "hidden" });
  const reread = page.waitForRequest("**/api/snapshot");
  launch.release();
  await toast.getByText("Agent launched").waitFor();
  await reread;
  // The page that the owner went to stays, without a dialog over it.
  assert.equal(new URL(page.url()).hash, "#local-projects");
  assert.equal(await dialog.count(), 0);

  list([plan]);
  await page.goto(base + "/?again");
  const refused = {
    status: 409,
    json: { error: "This agent already started." },
  };
  const start = await hold("/api/plans", refused);
  await map.getByText("Sample plan").click();
  await dialog.getByRole("button", { name: "Start now" }).click();
  await start.asked;
  await leave("#local-projects");
  await dialog.waitFor({ state: "hidden" });
  start.release();
  await toast.getByText("This agent already started.").waitFor();

  await page.goto(base + "/?once-more");
  await map.getByText("Sample plan").click();
  await dialog.getByText("Approved prompt").waitFor();
  list([]);
  await dialog.getByRole("button", { name: "Cancel plan" }).click();
  await dialog.getByText("Item no longer available").waitFor();
  await dialog.getByText("This agent already started.").waitFor();
  await shot("plan-gone");
  await page.keyboard.press("Escape");

  // The gateway says why, when it answers for the Mac.
  await page.route("**/api/accounts?**", (route) =>
    route.fulfill({ status: 503, json: { error: "No answer from your Mac." } }),
  );
  await page.reload();
  await tools.investigate("Crash sample");
  await dialog.getByText("No answer from your Mac.").waitFor();
});
