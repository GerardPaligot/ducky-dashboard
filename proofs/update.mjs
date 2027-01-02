import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { serveApp, showFailure } from "./lib/app.mjs";
import { pairedDevice } from "./lib/page.mjs";

// Nothing is installed without a confirmation, and the page says what happened.
const output = fileURLToPath(new URL("output", import.meta.url));
await mkdir(output, { recursive: true });
const { base, close } = await serveApp();
const browser = await chromium.launch({ channel: "chrome" });
const id = (digit) => digit.repeat(40);
const at = new Date().toISOString();
const live = { commit: id("a"), date: at };
const previous = { commit: id("b"), date: at };
const source = {
  ...{ id: "/work/app", name: "App" },
  ...{ repository: "example/app", workspaceCount: 1 },
  workspaces: [{ id: "/work/app", name: "Base" }],
  orchestrators: ["paseo"],
};
const offer = {
  commit: id("c"),
  date: at,
  changes: [{ title: "Sample change", url: "https://github.com/a/b/pull/1" }],
  gateway: false,
};
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const see = (text) =>
    page.getByText(text, { exact: false }).first().waitFor();
  const shot = (name) =>
    page.screenshot({ path: output + "/update-" + name + ".png" });
  const comesFrom = (repository) =>
    page
      .locator(".row", { hasText: "Updates come from" })
      .getByText(repository, { exact: true })
      .waitFor();
  let status = { live, previous, offer, sending: 0 };
  let refusal;
  let online = true;
  let loads = 0;
  let checks = 0;
  let slow = false;
  let removing = null;
  const sent = [];
  async function afterChecks(count) {
    const wanted = checks + count;
    const end = Date.now() + 6000;
    while (checks < wanted) {
      assert.ok(Date.now() < end, "The page stopped checking its version.");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  await page.clock.install();
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== base) return route.abort();
    if (url.pathname === "/") {
      loads++;
      if (slow) return afterChecks(2).then(() => route.continue());
    }
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (!online) return route.abort();
    if (request.method() === "POST") {
      sent.push([url.pathname, request.postDataJSON()]);
      if (refusal)
        return route.fulfill({ status: 409, json: { error: refusal } });
      return route.fulfill({ json: { ok: true } });
    }
    if (url.pathname === "/api/page/update") checks++;
    if (url.pathname === "/api/page/update")
      return route.fulfill(
        status ? { json: status } : { status: 404, json: {} },
      );
    if (url.pathname === "/api/page/folders")
      return route.fulfill({
        json: {
          ...{ id: "/work", name: "~/work" },
          folders: [{ id: source.id, name: "app", git: true, added: true }],
        },
      });
    if (url.pathname === "/api/page/folder")
      return route.fulfill({
        json: {
          ...{ id: source.id, name: source.name, added: true },
          repository: source.repository,
          tools: ["paseo", "orca"].map((id) => ({ id, known: true })),
          ...{ workspaces: [], links: [] },
        },
      });
    if (url.pathname === "/api/page/worktree-run")
      return route.fulfill({ json: removing });
    if (url.pathname === "/api/page/worktree-check")
      return route.fulfill({ json: { worktrees: [], errors: [] } });
    if (url.pathname === "/api/page/devices")
      return route.fulfill({ json: { devices: [] } });
    return route.fulfill({
      json: {
        ...{ agents: [], prs: [], tasks: [], projects: [] },
        ...{ sources: [source], errors: {} },
      },
    });
  });
  const run = (step, more = {}) => {
    const active = !["done", "failed"].includes(step);
    return { commit: offer.commit, step, at, active, ...more };
  };

  await page.goto(base + "/");
  await button("Update available").click();
  await see("Sample change");
  assert.equal(await page.getByText("Preparing").count(), 0);
  assert.equal(await page.getByText("Ready to install").count(), 0);
  await shot("offer");

  // The page asks more often during a preparation, so that it soon shows the end.
  status = { ...status, preparing: true };
  await page.clock.runFor(61000);
  await see("Preparing");
  await button("Update").waitFor();
  await button("Update available").waitFor();
  await shot("preparing");
  status = { live, previous, offer: { ...offer, ready: true }, sending: 0 };
  await page.clock.runFor(5500);
  await see("Ready to install");
  assert.equal(await page.getByText("Preparing").count(), 0);
  await button("Update available").waitFor();
  await shot("ready");
  await button("Update").click();
  await dialog.getByText("Update to ccccccc?").waitFor();
  await page.keyboard.press("Escape");
  assert.deepEqual(sent, []);
  await button("Update").click();
  await dialog.getByText("or some minutes on a busy Mac").waitFor();
  await shot("confirm");
  // The click came before the end of the preparation.
  status = { live, run: run("start"), preparing: true, sending: 0 };
  await button("Confirm update").click();
  await see("Finishing the preparation");
  await shot("finishing");
  status = { live, run: run("start"), sending: 0 };
  await page.clock.runFor(1500);
  await page.getByText("Starting", { exact: true }).waitFor();
  status = { live, run: run("check"), preparing: true, sending: 0 };
  await page.clock.runFor(1500);
  await see("Building");
  assert.deepEqual(sent, [
    ["/api/page/install-update", { type: "update", commit: offer.commit }],
  ]);
  assert.equal(await button("Update").count(), 0);
  await shot("running");

  // Ducky can stop before the page reads the last step.
  status = { live, run: run("start"), preparing: true, sending: 0 };
  await page.clock.runFor(1500);
  await see("Finishing the preparation");
  online = false;
  await page.clock.runFor(16000);
  await see("Restarting");
  assert.equal(await page.getByText("Cannot refresh Ducky").count(), 0);
  // A return to the previous version can wait four times, 3 minutes each.
  await page.clock.runFor(12 * 60000);
  await see("Restarting");
  assert.equal(await page.getByText("Cannot refresh Ducky").count(), 0);
  await page.clock.runFor(2 * 60000);
  await see("Cannot refresh Ducky");
  online = true;
  status = { live, run: run("restart"), sending: 1 };
  await page.clock.runFor(1500);
  await see("Waiting for a launch or a message");
  status = { ...status, sending: 0 };
  await page.clock.runFor(1500);
  await see("Restarting");
  online = false;
  await page.clock.runFor(16000);
  await see("Restarting");
  assert.equal(await page.getByText("Cannot refresh Ducky").count(), 0);
  assert.equal(loads, 1);

  // The new version answers before the release script confirms it.
  online = true;
  status = { live: offer, run: run("restart"), sending: 0 };
  await page.clock.runFor(1500);
  assert.equal(loads, 1);
  status = { live: offer, previous: live, run: run("done"), sending: 0 };
  await page.clock.runFor(1500);
  await page.getByRole("status").getByText("ccccccc is live").waitFor();
  assert.equal(loads, 2);
  await see("Up to date");
  await shot("done");

  const restores = "2026-01-31T10:00:00Z";
  status = { ...status, previous: { ...live, restores } };
  await page.reload();
  await button("Return to the previous version").click();
  await dialog.getByText("You would lose").waitFor();
  await shot("rollback");
  await page.keyboard.press("Escape");
  status = { ...status, previous: { ...live, services: true } };
  await page.reload();
  await button("Return to the previous version").click();
  await dialog.getByText("another version of the macOS services").waitFor();
  await shot("rollback-services");
  await page.keyboard.press("Escape");
  status = { ...status, previous: live };
  await page.reload();
  await button("Return to the previous version").click();
  await dialog.getByText("since then are kept").waitFor();
  await button("Confirm return").click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(sent.at(-1)[1], { type: "rollback", commit: live.commit });

  // A reload would lose a form that is being filled in.
  await page.goto(base + "/#projects");
  await page.reload();
  await button("Add project").click();
  await dialog.getByRole("button", { name: /^app Git repository/ }).click();
  await button("Change workspace").click();
  await dialog.getByLabel("Create worktree").check();
  await dialog.getByLabel("Workspace name").fill("Sample draft");
  const kept = loads;
  status = { live, offer, sending: 0 };
  await page.clock.runFor(61000);
  // The page has read the new version, so a reload would have started.
  await see("Update available");
  await page.clock.runFor(61000);
  assert.equal(loads, kept);
  assert.equal(
    await dialog.getByLabel("Workspace name").inputValue(),
    "Sample draft",
  );
  await page.keyboard.press("Escape");
  await page.clock.runFor(61000);
  await page.getByRole("status").getByText("aaaaaaa is live").waitFor();
  assert.equal(loads, kept + 1);

  // Ducky removes worktrees without the page, so a new version does not wait for it.
  const worktree = {
    ...{ id: "/work/one", title: "Task one", project: "App" },
    ...{ head: id("e"), group: "safe" },
  };
  const removal = (state) => ({
    id: crypto.randomUUID(),
    place: {},
    results: [{ worktree, state }],
  });
  removing = removal("removing");
  await page.clock.runFor(16000);
  await button("Worktrees").click();
  await see("Removing…");
  status = { live: offer, sending: 0 };
  await page.clock.runFor(61000);
  await page.getByRole("status").getByText("ccccccc is live").waitFor();
  assert.equal(loads, kept + 2);
  await see("Removing…");
  removing = { ...removing, results: removal("removed").results };
  await page.clock.runFor(1500);
  await see("1 of 1 worktree removed");
  // The page sends this when the owner leaves. A reload before it would cancel it.
  const left = page.waitForResponse("**/api/page/dismiss-removal");
  await page.goto(base + "/#updates");
  await left;

  // A release from before this feature has no such address.
  status = { live: offer, run: run("restart"), sending: 0 };
  await page.reload();
  await see("Restarting");
  const before = loads;
  // The old page still checks its version while the new one is slow to answer.
  // Another reload would cancel the first one.
  slow = true;
  status = undefined;
  await page.clock.runFor(1500);
  await page.locator(".version").waitFor({ state: "detached" });
  assert.equal(loads, before + 1);
  slow = false;

  const message = "ccccccc does not answer. aaaaaaa is live again.";
  status = {
    live,
    previous,
    offer,
    run: run("failed", { message }),
    sending: 0,
  };
  await page.reload();
  await page.getByRole("alert").getByText(message).waitFor();
  await button("Update failed").waitFor();
  // An older version does not say the step.
  assert.equal(await page.getByText("Failed step").count(), 0);
  for (const [during, name] of [
    ["start", "the start of the update"],
    ["download", "the download"],
    ["install", "the packages"],
    ["check", "the build"],
    ["restart", "the restart"],
  ]) {
    status = { ...status, run: run("failed", { message, during }) };
    await page.reload();
    await page.getByRole("alert").getByText(`Failed step: ${name}`).waitFor();
  }
  await shot("failed");
  // The next version is ready, and the reason of the failure stays.
  status = {
    ...status,
    offer: { ...offer, commit: id("d"), ready: true },
    // The script that made it can still be ending.
    preparing: true,
  };
  await page.reload();
  await see("Ready to install");
  assert.equal(await page.getByText("Preparing").count(), 0);
  await button("Update available").waitFor();
  await page.getByRole("alert").getByText("Failed step: the restart").waitFor();

  const commands = ["npm run setup", "npm run release"];
  status = {
    live,
    offer: {
      ...{ ...offer, gateway: true, commands },
      gatewayCommands: ["npm run remote:setup -- gateway"],
    },
    // The one of the offer before can still run.
    preparing: true,
    sending: 0,
  };
  await page.reload();
  await see("npm run setup");
  assert.equal(await page.getByText("Preparing").count(), 0);
  await see("npm run remote:setup -- gateway");
  assert.equal(await button("Update").count(), 0);
  await shot("services");

  for (const [ci, text] of [
    ["pending", "still running"],
    ["failed", "Its CI failed"],
    ["none", "no CI result"],
  ]) {
    status = { live, held: { commit: id("d"), ci }, sending: 0 };
    await page.reload();
    await see(text);
    assert.equal(await button("Update available").count(), 0);
  }
  // The repository of the updates. A name that Ducky cannot read keeps the dialog open.
  const change = button("Change where the updates come from");
  assert.equal(await change.count(), 0);
  status = { live, repository: "example/ducky", sending: 0 };
  await page.reload();
  await comesFrom("example/ducky");
  // The command of the terminal, and what the owner has to add.
  const command = page.locator(".row", { hasText: "Command ducky" });
  assert.equal(await command.count(), 0);
  const path = "~/.local/bin/ducky";
  status = { ...status, command: { path } };
  await page.reload();
  await command.getByText(path, { exact: true }).waitFor();
  assert.equal(await command.locator(".waiting").count(), 0);
  const problem = "Add this line to ~/.bashrc:";
  const line = "export PATH=sample";
  status = { ...status, command: { path, problem, line } };
  await page.reload();
  await command.getByText(problem, { exact: true }).waitFor();
  assert.equal(await command.locator("pre").innerText(), line);
  await shot("command");
  await change.click();
  const name = dialog.getByLabel("Repository", { exact: true });
  assert.equal(await name.inputValue(), "example/ducky");
  await name.fill("ducky");
  assert(await button("Change repository").isDisabled());
  await name.fill("sample/ducky");
  refusal = "Ducky cannot read sample/ducky. Nothing changed.";
  await button("Change repository").click();
  await dialog.getByRole("alert").getByText(refusal).waitFor();
  await shot("repository-refused");
  refusal = undefined;
  status = {
    ...{ live, previous, sending: 0 },
    ...{ repository: "sample/ducky", other: true },
    offer: {
      ...{ ...offer, changes: [], date: "2026-01-01T10:00:00Z" },
      ...{ gateway: true, gatewayCommands: ["git fetch sample"] },
    },
    held: { commit: id("d"), ci: "pending" },
  };
  await button("Change repository").click();
  await dialog.waitFor({ state: "detached" });
  const asked = ["/api/page/change-repository", { repository: "sample/ducky" }];
  assert.deepEqual(sent.splice(-2), [asked, asked]);
  await comesFrom("sample/ducky");
  await see("The first version from sample/ducky");
  await see("no commit in common");
  await see("It is older than your version.");
  await see("ddddddd is the latest there");
  await shot("repository");
  // Without a name, the default one comes back.
  await change.click();
  await name.fill(" ");
  await button("Change repository").click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(sent.pop()[1], { repository: null });
  await button("Update").click();
  await dialog
    .getByText("This is the first version from sample/ducky. It can run any")
    .waitFor();
  await dialog.getByText("git fetch sample").waitFor();
  await shot("repository-confirm");
  await button("Confirm update").click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(sent.pop(), [
    "/api/page/install-update",
    { type: "update", commit: offer.commit, repository: "sample/ducky" },
  ]);
  // A paired device can confirm it, and not choose the repository.
  const device = await pairedDevice(page, base);
  await page.route(device + "/api/**", (route) => {
    const { pathname } = new URL(route.request().url());
    return route.fulfill({
      json:
        pathname === "/api/page/update"
          ? status
          : {
              ...{ agents: [], prs: [], tasks: [], projects: [] },
              ...{ sources: [source], errors: {} },
            },
    });
  });
  await page.goto(device + "/#updates");
  await comesFrom("sample/ducky");
  await button("Update").waitFor();
  // A newer version with a commit in common, whose changes are known.
  status = { ...status, offer };
  await page.reload();
  await see("Sample change");
  for (const text of ["no commit in common", "It is older than"])
    assert.equal(await page.getByText(text).count(), 0, text);
  assert.equal(await change.count(), 0);
  await page.goto(base + "/#updates");

  status = { live, problem: "Ducky cannot check for updates.", sending: 0 };
  await page.reload();
  await see("cannot check for updates");

  await page.setViewportSize({ width: 390, height: 800 });
  const file = "/Users/sample/Library/LaunchAgents/local.ducky.tunnel.plist";
  const stays = `The tunnel in ${file} is not as Ducky writes it, so it stays.`;
  status = { live, sending: 0, run: run("done", { message: stays }) };
  await page.reload();
  const said = page.locator(".version small", { hasText: stays });
  await said.waitFor();
  assert(await said.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shot("phone-message");
  await page.goto(base + "/?demo");
  await button("Update available").click();
  await change.click();
  await name.fill("sample/ducky");
  await button("Change repository").click();
  await see("The first version from sample/ducky");
  await see("Ready to install");
  await page.locator(".version").scrollIntoViewIfNeeded();
  await shot("phone-offer");
  await button("Update").click();
  await button("Confirm update").click();
  await see("Restarting");
  await page.clock.runFor(4000);
  await see("Demo · 5d6e7f8 is live");
  await button("Return to the previous version").scrollIntoViewIfNeeded();
  await shot("phone");
  // The demo sent nothing. The last one is the result of the removal, which the owner left.
  assert.deepEqual(
    sent.map(([path]) => path),
    [
      ...["/api/page/install-update", "/api/page/install-update"],
      "/api/page/dismiss-removal",
    ],
  );
  console.log("an update asks first, reloads the page and explains a failure");
} catch (error) {
  await showFailure(browser, "update");
  throw error;
} finally {
  await browser.close();
  await close();
}
