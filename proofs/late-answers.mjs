import { missed, tryAgain } from "./lib/clicks.mjs";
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
  const launch = await hold("/api/page/launch", {
    json: { assignment: { status: "started", orchestrator: "paseo" } },
  });
  await map.getByText("Example task").first().click();
  await button("New agent").click();
  await pickBot("Builder");
  await button("Start Builder").click();
  await launch.asked;
  await leave("#agents");
  await dialog.waitFor({ state: "hidden" });
  const reread = page.waitForRequest("**/api/page/overview");
  launch.release();
  await toast.getByText("Agent launched").waitFor();
  await reread;
  // The page that the owner went to stays, without a dialog over it.
  assert.equal(new URL(page.url()).hash, "#agents");
  assert.equal(await dialog.count(), 0);

  // The same for a plan. A refused one keeps its form, with the choices and the reason.
  await page.goto(base + "/" + project);
  await map.getByText("Example task").first().click();
  await button("New agent").click();
  await pickBot("Builder");
  await tools.adjust();
  await dialog.getByLabel("Start later").check();
  await tools.field("Start when").selectOption("agent");
  await tools.field("Agent to wait for").selectOption("other");
  const no = await hold("/api/page/change-plan", {
    status: 409,
    json: { error: "This is already done. Start the agent now." },
  });
  no.release();
  await button("Plan Builder").click();
  await dialog.waitFor({ state: "hidden" });
  await tryAgain(page);
  await dialog.getByText(/This is already done\./).waitFor();
  await tools.adjust();
  assert.equal(await tools.field("Agent to wait for").inputValue(), "other");
  const late = await hold("/api/page/change-plan", { json: { ok: true } });
  await button("Plan Builder").click();
  await late.asked;
  await leave("#devices");
  await dialog.waitFor({ state: "hidden" });
  late.release();
  await toast
    .getByText("Agent planned. It starts when the agent “Unlinked session”")
    .waitFor();
  assert.equal(new URL(page.url()).hash, "#devices");
  await map.getByRole("heading", { name: "Devices", exact: true }).waitFor();
  assert.equal(await dialog.count(), 0);

  list([plan]);
  await page.goto(base + "/?again");
  const refused = {
    status: 409,
    json: { error: "This agent already started." },
  };
  const start = await hold("/api/page/change-plan", refused);
  await map.getByText("Sample plan").click();
  await dialog.getByRole("button", { name: "Start now" }).click();
  await start.asked;
  await leave("#agents");
  await dialog.waitFor({ state: "hidden" });
  start.release();
  await toast.getByText("This agent already started.").waitFor();

  await page.goto(base + "/?once-more");
  await map.getByText("Sample plan").click();
  // The form of a plan reads its project, and shares the overview of the page.
  const reads = [];
  const note = (request) => reads.push(new URL(request.url()).pathname);
  page.on("request", note);
  await button("Change").click();
  await dialog.getByText("Choose what the start waits for.").waitFor();
  page.off("request", note);
  const count = (path) => reads.filter((read) => read === path).length;
  assert.equal(count("/api/page/project"), 1);
  assert.equal(count("/api/page/overview"), 0);
  await button("Cancel").click();
  await map.getByText("Sample plan").click();
  await dialog.getByText("Approved prompt").waitFor();
  list([]);
  await dialog.getByRole("button", { name: "Cancel plan" }).click();
  await dialog.waitFor({ state: "hidden" });
  // The plan left the list, so a notice says why.
  await missed(page).getByText("This agent already started.").waitFor();
  await shot("plan-gone");

  // The gateway says why, when it answers for the Mac.
  await page.route("**/api/page/accounts?**", (route) =>
    route.fulfill({ status: 503, json: { error: "No answer from your Mac." } }),
  );
  await page.reload();
  await tools.openTask("Synthetic task");
  await tools.openMore();
  await tools.newAgent.click();
  await dialog.getByText("No answer from your Mac.").waitFor();
});
