import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { serveApp, showFailure } from "./app.mjs";

// A form must never start work in a tool that the user did not choose.
const output = fileURLToPath(new URL("output", import.meta.url));
await mkdir(output, { recursive: true });
const { base, close } = await serveApp();
const browser = await chromium.launch({ channel: "chrome" });
const id = "11111111-1111-4111-8111-111111111111";
const source = {
  id: "/work/app",
  name: "App",
  enabled: true,
  canStart: true,
  repository: "example/app",
  workspaceCount: 1,
  workspaces: [{ id: "/work/app", name: "Base" }],
};
const project = {
  id,
  name: "Backlog",
  repository: "example/app",
  sourceId: source.id,
  workspaceId: source.id,
  workspaceName: "Base",
  tasks: { tracker: "asana", kind: "project", id: "7" },
};
const task = { id: "42", title: "Sample task", url: "" };
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  let orchestrators = ["paseo", "orca"];
  const sent = [];
  let searches = 0;
  await page.clock.install();
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== base) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (request.method() === "POST") {
      const { orchestrator, tasks } = request.postDataJSON();
      sent.push([url.pathname, orchestrator, ...(tasks ? [tasks] : [])]);
      return route.fulfill({ status: 409, json: { error: "Proof" } });
    }
    if (url.pathname === "/api/models") return route.fulfill({ json: [] });
    if (url.pathname === "/api/accounts")
      return route.fulfill({
        json: { accounts: [{ id: "one", name: "One", usable: true }] },
      });
    if (url.pathname === "/api/asana-projects") {
      searches++;
      return route.fulfill({
        json: {
          projects: [{ id: "8", name: "Roadmap", asanaKind: "project" }],
        },
      });
    }
    if (url.pathname.includes("/tasks/"))
      return route.fulfill({ json: { task, prs: [] } });
    return route.fulfill({
      json: {
        agents: [],
        prs: [],
        issues: [],
        tasks: [task],
        projects: [project],
        sources: [{ ...source, orchestrators }],
        errors: orchestrators.includes("orca") ? {} : { orca: "Check Orca." },
        csrf: "proof",
      },
    });
  });
  const dialog = page.getByRole("dialog");
  const tool = dialog.getByLabel("Orchestrator");
  const button = (name) => dialog.getByRole("button", { name, exact: true });

  async function losesOrca(submit, name) {
    await tool.selectOption("orca");
    // The form first reads the accounts. A trial click waits for the button.
    await button(submit).click({ trial: true });
    orchestrators = ["paseo"];
    await page.clock.runFor(16000);
    await dialog.getByText("Orca is not available for this project").waitFor();
    assert.equal(await tool.inputValue(), "orca");
    assert.ok(await button(submit).isDisabled());
    await page.screenshot({ path: output + "/" + name + ".png" });
    orchestrators = ["paseo", "orca"];
    await page.clock.runFor(16000);
    await dialog
      .getByText("Orca is not available for this project")
      .waitFor({ state: "detached" });
    await button(submit).click();
  }

  await page.goto(base + "/#projects/" + id + "/tasks/42");
  await button("New agent").click();
  await losesOrca("Launch agent", "launch-tool-missing");
  await dialog.getByText("Proof", { exact: false }).last().waitFor();
  assert.deepEqual(sent, [["/api/launch", "orca"]]);

  await page.goto(base + "/#projects");
  await page.reload();
  await page.getByRole("button", { name: "New project" }).first().click();
  await dialog.getByLabel("Asana", { exact: true }).check();
  await dialog.getByText("Roadmap").click();
  await dialog.getByLabel("Workspace name").fill("Sample");
  await losesOrca("Create project", "project-tool-missing");
  await dialog.getByText("Proof", { exact: false }).last().waitFor();
  const roadmap = { tracker: "asana", kind: "project", id: "8" };
  assert.deepEqual(sent.at(-1), ["/api/projects", "orca", roadmap]);

  searches = 0;
  await page.reload();
  await page.getByRole("button", { name: "New project" }).first().click();
  await dialog.getByText("Issues of example/app").waitFor();
  await button("Create project").click();
  await dialog.getByText("Proof", { exact: false }).last().waitFor();
  assert.deepEqual(sent.at(-1), [
    "/api/projects",
    "paseo",
    { tracker: "github" },
  ]);
  assert.equal(searches, 0);
  console.log("forms keep the chosen tool while it does not answer");
} catch (error) {
  await showFailure(browser, "launch");
  throw error;
} finally {
  await browser.close();
  await close();
}
