import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { diskHere } from "../server/computers/disk.ts";
import { realGit } from "../server/git.ts";
import { createDucky } from "../server/server.ts";
import { folder } from "../testing/folder.ts";
import { noSources, showFailure } from "./lib/app.mjs";

// A paired phone hears about a change, opens it and reads an agent's edits.
const output = fileURLToPath(new URL("output", import.meta.url));
await mkdir(output, { recursive: true });
const shot = (page, name) =>
  page.screenshot({ path: join(output, "away-" + name + ".png") });

const checkout = folder("proof");
const git = (...args) =>
  execFileSync(
    "git",
    ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args],
    { cwd: checkout },
  );
git("init", "-q", "-b", "main");
git("remote", "add", "origin", "https://github.com/example/app.git");
await writeFile(join(checkout, "Tab.kt"), "one\ntwo\n");
git("add", ".");
git("commit", "-qm", "base");
git("update-ref", "refs/remotes/origin/main", "HEAD");
git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
await writeFile(join(checkout, "Tab.kt"), "one\nTWO\n");
await writeFile(join(checkout, "New.kt"), "fresh\n");

const probe = createServer().listen(0);
await once(probe, "listening");
const { port } = probe.address();
probe.close();
await once(probe, "close");
const origin = "http://localhost:" + port;
const url = "paseo://h/mac/agent/a1";
const pr = {
  number: 7,
  title: "Restore the tab",
  url: "https://github.com/example/app/pull/7",
  branch: "fix",
  ci: "pending",
  review: "pending",
  mine: true,
};
const agent = (id, more) => ({
  id,
  title: "Edit " + id,
  provider: "codex",
  status: "idle",
  updatedAt: new Date().toISOString(),
  cwd: checkout,
  path: checkout,
  parsableTitle: "",
  reusable: false,
  ...more,
});
const tool = (id, agents, more) => ({
  id,
  async inventory() {
    return {
      projects: [{ root: checkout, name: "App", handle: "app", git: true }],
      workspaces: [{ path: checkout, root: checkout, name: "Main" }],
      agents,
      busy: [],
    };
  },
  ...more,
});
const phoneAgent = agent("a1", { url });
const sent = [];
const { local, remote, observe } = createDucky(
  {
    ...noSources(),
    disk: diskHere,
    git: realGit,
    orchestrators: [
      tool("paseo", [phoneAgent]),
      tool("orca", [agent("o1")], { async open() {} }),
    ],
    async readSources() {
      // A notice is only about a list that was read after its page opened.
      const code = new Map([
        ["example/app", { readAt: new Date().toISOString() }],
      ]);
      const states = { tasks: new Map(), code };
      return { tasks: [], prs: [{ ...pr }], errors: {}, states };
    },
    async readProjectSources() {
      return { tasks: [], prs: [{ ...pr }], errors: {} };
    },
    async readProjectPulls() {
      return [{ ...pr }];
    },
    home: checkout,
    arrived: async () => false,
    pullsReadAt: () => undefined,
    async readPRState() {
      return "OPEN";
    },
    async sendPush(_, message) {
      sent.push(message);
      return true;
    },
  },
  origin,
);
local.listen(0, "127.0.0.1");
remote.listen(port, "localhost");
await Promise.all([once(local, "listening"), once(remote, "listening")]);
const mac = "http://127.0.0.1:" + local.address().port;
const { csrf } = await (await fetch(mac + "/api/snapshot")).json();
const post = async (path, body) =>
  (
    await fetch(mac + path, {
      method: "POST",
      headers: {
        origin: mac,
        "content-type": "application/json",
        "x-ducky-token": csrf,
      },
      body: JSON.stringify(body),
    })
  ).json();
const { project } = await post("/api/projects", {
  ...{ sourceId: checkout, workspaceId: checkout },
  tasks: { tracker: "written", id: checkout },
});
assert.ok(project);
await observe();

const browser = await chromium.launch({ channel: "chrome" });
const failures = [];
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    permissions: ["notifications"],
  });
  await context.addInitScript(() => {
    // Only the browser's own service is replaced. The rest is real.
    // Like a real subscription, it outlives a reload.
    const subscription = {
      endpoint: "https://web.push.apple.com/proof",
      toJSON: () => ({
        keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) },
      }),
      unsubscribe: async () => localStorage.removeItem("proof") ?? true,
    };
    PushManager.prototype.getSubscription = async () =>
      localStorage.getItem("proof") ? subscription : null;
    PushManager.prototype.subscribe = async () => {
      localStorage.setItem("proof", "1");
      return subscription;
    };
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => failures.push(error.message));
  page.setDefaultTimeout(6000);
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.goto(origin);
  const { key } = await post("/api/devices/key", {});
  await page.getByLabel("Pairing key").fill(key);
  await button("Pair device").click();
  // No page is empty here, and Devices says what only the Mac can do.
  const main = page.getByRole("main");
  await button("Projects").click();
  await main.getByRole("button", { name: "Actions for App" }).waitFor();
  await shot(page, "projects");
  await button("Agents").click();
  await main.getByLabel("Default orchestrator").waitFor();
  await main.getByRole("switch", { name: /Start planned agents/ }).waitFor();
  await shot(page, "agents");
  // This server does not run from a release.
  await button("Updates").click();
  await main.getByText("does not run from a release").waitFor();
  assert.equal(await button("Updates").getAttribute("title"), "Updates");
  await shot(page, "updates");
  await button("Devices").click();
  await main.getByText("only in Ducky on your Mac").waitFor();
  assert.equal(await button("Pair a device").count(), 0);
  await button("Turn on notifications").click();
  await button("Turn off").waitFor();
  assert.equal(sent.pop().title, "Notifications are on");
  await page.getByLabel("Show titles").click();
  await page.waitForFunction(
    async () =>
      (await (await fetch("/api/notifications")).json()).choices.titles,
  );
  await shot(page, "devices");

  // The owner hears of their pull request while its project is open, as on their Mac.
  const openProject = async () => {
    const path = `/api/projects/${project.id}?now=1`;
    assert.equal((await fetch(mac + path)).status, 200);
  };
  await openProject();
  await observe();
  sent.splice(0);

  // The owner leaves for an hour. CI fails meanwhile.
  await page.evaluate(() =>
    localStorage.setItem(
      "ducky.away",
      JSON.stringify({ last: Date.now() - 3600000 }),
    ),
  );
  pr.ci = "failed";
  await openProject();
  await observe();
  const [message] = sent.splice(0);
  assert.deepEqual(message, {
    title: "CI failed · PR #7",
    body: "Restore the tab",
    path: "/#open/example%2Fapp%237",
  });
  const [worker] = context.serviceWorkers();
  await worker.evaluate(async (data) => {
    self.dispatchEvent(
      new PushEvent("push", {
        data: new TextEncoder().encode(JSON.stringify(data)),
      }),
    );
    for (let i = 0; i < 50; i++) {
      const [shown] = await self.registration.getNotifications();
      if (shown)
        return self.dispatchEvent(
          new NotificationEvent("notificationclick", { notification: shown }),
        );
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw Error("No notification");
  }, message);
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "Restore the tab" }).waitFor();
  await button("Close").click();

  await page.reload();
  const away = page.locator("section").filter({ hasText: "Since you left" });
  await away.getByRole("button", { name: /CI failed.*Restore/ }).waitFor();
  await shot(page, "since");
  await away.getByRole("button", { name: "Dismiss" }).click();
  await away.waitFor({ state: "detached" });

  // Paseo's phone app opens its link. Orca's cannot, so it has none.
  const link = page.getByRole("link", { name: "Open in Paseo" }).first();
  assert.equal(await link.getAttribute("href"), url);
  assert.equal(await page.getByText("Open in Orca").count(), 0);

  await page
    .getByRole("button", { name: /Edit a1/ })
    .first()
    .click();
  await dialog.getByText("Compared with origin/main").waitFor();
  await dialog.getByText("shared with 1 other agent").waitFor();
  await dialog.getByText("Tab.kt").click();
  await dialog.getByText("+TWO").waitFor();
  await dialog.getByText("New.kt").click();
  await dialog.getByText("+fresh").waitFor();
  await shot(page, "changes");
  await page.goto(origin + "/#open/Agent%3Agone");
  await page.getByText("This item is no longer open").waitFor();

  await button("Devices").click();
  await button("Turn off").click();
  await button("Turn on notifications").waitFor();

  // Removing a project also hides what its agents did.
  const history = async () =>
    (await (await fetch(mac + "/api/snapshot")).json()).activity.map(
      (a) => a.item,
    );
  phoneAgent.status = "waiting";
  await observe();
  assert.deepEqual(await history(), ["Agent:a1", "example/app#7"]);
  await post("/api/projects/remove", { sourceId: checkout });
  assert.deepEqual(await history(), ["example/app#7"]);
  assert.deepEqual(failures, []);
  console.log("notification, since you left, Paseo link and changes work");
} catch (error) {
  await showFailure(browser, "away");
  throw error;
} finally {
  await browser.close();
  for (const server of [local, remote]) server.closeAllConnections();
  local.close();
}
