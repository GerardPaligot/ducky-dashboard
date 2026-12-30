import assert from "node:assert/strict";
import { withServices } from "../shared/services.ts";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { serveApp, showFailure } from "./lib/app.mjs";
import { noteIn, tryAgain } from "./lib/clicks.mjs";
import { bot, mate, openDetails, readPrompt } from "./lib/bots.mjs";
import { toolList } from "./lib/tools.mjs";

// A form must never start work on an account that the user did not choose.
const output = fileURLToPath(new URL("output", import.meta.url));
await mkdir(output, { recursive: true });
const { base, close } = await serveApp();
const browser = await chromium.launch({ channel: "chrome" });
const id = "11111111-1111-4111-8111-111111111111";
const source = {
  id: "/work/app",
  orchestrators: ["paseo", "orca"],
  name: "App",
  repository: "example/app",
  workspaceCount: 1,
  workspaces: [{ id: "/work/app", name: "Base" }],
};
const project = withServices({
  id,
  name: "Backlog",
  repository: "example/app",
  sourceId: source.id,
  workspaceId: source.id,
  workspaceName: "Base",
  tasks: { tracker: "asana", kind: "project", id: "7" },
});
const task = {
  id: "42",
  title: "Sample task",
  url: "",
  projects: [{ id: "7", name: "Backlog" }],
};
const other = { id: "43", title: "Task of no project", url: "" };
const bots = [
  bot(source.id, "Coder", { settings: { account: "codex" } }),
  bot(source.id, "Second", {
    settings: { provider: "claude", account: "work" },
  }),
];
const agent = (value) => ({
  orchestrator: "paseo",
  canStop: false,
  canOpen: false,
  status: "idle",
  updatedAt: "2026-01-01T00:00:00Z",
  provider: "claude/opus",
  workspace: { id: source.id, name: "Base" },
  ...value,
});
const long = "a-very-long-address-for-a-phone-screen@subdomain.example.com";
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  page.setDefaultTimeout(6000);
  const server = {
    preferred: new Map(),
    claude: [
      { id: "work", name: "work@example.com", usable: true },
      { id: "personal", name: long, usable: true },
    ],
    fails: false,
    changed: false,
  };
  const sent = [];
  const queries = [];
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== base) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const query = Object.fromEntries(url.searchParams);
    const key = query.orchestrator + "." + query.provider;
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      if (url.pathname === "/api/accounts") {
        const key = body.orchestrator + "." + body.provider;
        assert.equal(body.sourceId, source.id);
        await server.saving;
        if (server.unsaved)
          return route.fulfill({
            status: 409,
            json: { error: server.unsaved },
          });
        if (body.account) server.preferred.set(key, body.account);
        else server.preferred.delete(key);
        return route.fulfill({ json: { ok: true } });
      }
      if (server.refused)
        return route.fulfill({ status: 409, json: { error: server.refused } });
      sent.push(body);
      return route.fulfill({
        json: {
          id: "new",
          accountChanged: server.changed || undefined,
          assignment: {
            ...body,
            status: "started",
            createdAt: "2026-01-01T00:00:00Z",
          },
        },
      });
    }
    if (url.pathname === "/api/tools") return route.fulfill({ json: toolList });
    if (url.pathname === "/api/models") {
      queries.push(query);
      return route.fulfill({ json: [] });
    }
    if (url.pathname === "/api/accounts") {
      if (server.fails)
        return route.fulfill({
          status: 502,
          json: { error: "Ducky could not read the accounts." },
        });
      const placed = "project" in query || "run" in query;
      return route.fulfill({
        json: {
          accounts:
            query.provider === "claude"
              ? server.claude
              : [{ id: "codex", name: "Codex", usable: true }],
          sourceId: placed ? source.id : undefined,
          preferred: placed ? server.preferred.get(key) : undefined,
        },
      });
    }
    if (url.pathname === "/api/changes")
      return route.fulfill({ json: { base: "main", files: [], hidden: 0 } });
    if (url.pathname.includes("/tasks/"))
      return route.fulfill({ json: { task, prs: [] } });
    return route.fulfill({
      json: {
        agents: [
          agent({ id: "known", title: "Known agent", account: "personal" }),
          agent({ id: "other", title: "Other agent", orchestrator: "orca" }),
          agent({
            id: "orca-known",
            title: "Known Orca agent",
            orchestrator: "orca",
            account: "personal",
          }),
        ],
        prs: [],
        bots,
        tasks: [task, other],
        projects: [project],
        sources: [source],
        errors: {},
        csrf: "proof",
      },
    });
  });
  const dialog = page.getByRole("dialog");
  const field = dialog.getByRole("combobox", {
    name: "Account",
    exact: true,
  });
  const provider = dialog.getByLabel("Provider");
  const tool = dialog.getByLabel("Orchestrator");
  const button = (name) => dialog.getByRole("button", { name, exact: true });
  const fits = async () =>
    assert.ok(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
      "The form overflows",
    );
  const setup = dialog.locator(".launch-details > summary");
  const launchOf = async (name) => {
    await page.goto("about:blank");
    await page.goto(base + "/#projects/" + id + "/tasks/42");
    await button("Start").click();
    await mate(dialog, name).check();
  };
  // The form of a new bot, where the default account of the project applies.
  const open = async (address = "/#projects/" + id) => {
    await page.goto("about:blank");
    await page.goto(base + address);
    await page.locator(".project-tabs").getByText("Team").click();
    await page.getByRole("button", { name: "New bot", exact: true }).click();
    await dialog.getByLabel("Name").waitFor();
  };

  // One account needs no choice.
  await launchOf("Coder");
  await openDetails(dialog);
  await dialog.getByText("Account · Codex", { exact: true }).waitFor();
  await button("Start Coder").click({ trial: true });
  assert.equal(await field.count(), 0);
  await button("Start Coder").click();
  await page.locator(".toast").getByText("Agent launched").waitFor();
  assert.equal(sent.at(-1).account, "codex");

  // Several accounts and no default.
  await open();
  await provider.selectOption("claude");
  await field.waitFor();
  assert.equal(await field.inputValue(), "");
  assert.ok(await button("Create bot").isDisabled());
  await field.selectOption("personal");
  await button("Create bot").click({ trial: true });
  assert.equal(queries.at(-1).account, "personal");
  await fits();
  await page.screenshot({ path: output + "/account-phone.png" });
  await button("Set as project default").click();
  await dialog.getByText("Default account of this project.").waitFor();

  // An account picked while a default is saved stays picked.
  await button("Remove default").click();
  await button("Remove default").waitFor({ state: "detached" });
  let saved;
  server.saving = new Promise((resolve) => (saved = resolve));
  await button("Set as project default").click();
  await field.selectOption("work");
  saved();
  await button("Remove default").waitFor();
  assert.equal(await field.inputValue(), "work");

  // The change shows at once. A refusal brings the old default back, and says why.
  server.unsaved = "The accounts changed.";
  server.saving = new Promise((resolve) => (saved = resolve));
  await button("Remove default").click();
  await button("Remove default").waitFor({ state: "detached" });
  await button("Set as project default")
    .and(page.locator(":enabled"))
    .waitFor();
  saved();
  await noteIn(dialog).getByText(server.unsaved).waitFor();
  await button("Remove default").waitFor();
  server.unsaved = undefined;

  // The choice belongs to one tool.
  await tool.selectOption("orca");
  await dialog.getByText(/that you start there by hand/).waitFor();
  assert.equal(await field.inputValue(), "");
  assert.ok(await button("Create bot").isDisabled());
  await fits();
  await launchOf("Second");
  await openDetails(dialog);
  await tool.selectOption("orca");
  await dialog.getByText(/that you start there by hand/).waitFor();
  assert.equal(await field.inputValue(), "");
  assert.ok(await button("Start Second").isDisabled());
  await field.selectOption("work");
  await setup.getByText("Orca (changed)").waitFor();
  assert.ok(!(await readPrompt(dialog)).includes("example.com"));
  await fits();
  await page.screenshot({ path: output + "/account-orca-phone.png" });
  server.changed = true;
  await button("Start Second").click();
  await page
    .locator(".toast")
    .getByText(/Ducky cannot confirm its account/)
    .waitFor();
  assert.equal(sent.at(-1).account, "work");
  assert.ok(!sent.at(-1).prompt.includes("example.com"));

  // A refusal reads the accounts again. The one that is left is not taken silently.
  const both = server.claude;
  await launchOf("Second");
  await openDetails(dialog);
  await tool.selectOption("orca");
  await field.selectOption("personal");
  server.claude = [both[0]];
  server.refused = "This account was removed.";
  await button("Start Second").click();
  await noteIn(dialog).getByText(server.refused).waitFor();
  await tryAgain(page);
  await field
    .locator("option", { hasText: long })
    .waitFor({ state: "detached" });
  assert.equal(await field.inputValue(), "");
  assert.ok(await button("Start Second").isDisabled());
  await field.selectOption("work");
  await button("Start Second").click({ trial: true });
  server.claude = both;
  server.refused = undefined;

  // The default applies to the next form, until it is gone.
  await open();
  await provider.selectOption("claude");
  await field.waitFor();
  assert.equal(await field.inputValue(), "personal");
  for (const [accounts, reason] of [
    [[server.claude[0], { ...server.claude[1], usable: false }], "signed out"],
    [[server.claude[0]], "removed"],
  ]) {
    server.claude = accounts;
    await open();
    await provider.selectOption("claude");
    await dialog
      .getByText(new RegExp("project(, a-very\\S+,)? was " + reason))
      .waitFor();
    assert.equal(await field.inputValue(), "");
    assert.ok(await button("Create bot").isDisabled());
    await fits();
    await page.screenshot({
      path: `${output}/account-${reason.replace(" ", "-")}.png`,
    });
  }
  // An unreadable account may be the right one, so the other is not taken.
  server.claude = [
    both[0],
    { id: "personal", name: "Personal", usable: false, unread: true },
  ];
  await open();
  await provider.selectOption("claude");
  await dialog.getByText(/project, Personal, could not be checked/).waitFor();
  assert.equal(await field.inputValue(), "");
  await field
    .locator("option", { hasText: "Personal · Could not be checked" })
    .waitFor({ state: "attached" });
  server.fails = true;
  await open();
  await provider.selectOption("claude");
  await dialog.getByText("Ducky could not read the accounts.").waitFor();
  assert.ok(await button("Create bot").isDisabled());
  server.fails = false;
  await button("Retry").click();
  await field.waitFor();
  assert.ok(await button("Create bot").isDisabled());
  await field.selectOption("work");
  await button("Create bot").click({ trial: true });

  // An agent names its account, or says that Ducky does not know it.
  server.claude = [
    { id: "work", name: "work@example.com", usable: true },
    { id: "personal", name: long, usable: true },
  ];
  await page.goto("about:blank");
  await page.goto(base + "/#open/Agent%3Aknown");
  await dialog.getByText("Account · " + long).waitFor();
  await fits();
  await page.screenshot({ path: output + "/account-agent.png" });
  await button("Reuse agent").click();
  const chosen = dialog
    .getByRole("group", { name: "Which agent continues?" })
    .getByRole("radio", { checked: true });
  await chosen
    .and(dialog.getByRole("radio", { name: /Known agent/ }))
    .waitFor();
  await openDetails(dialog);
  await dialog.getByText("Account · " + long).waitFor();
  await page.goto("about:blank");
  await page.goto(base + "/#open/Agent%3Aother");
  await dialog.getByText("Account unknown").waitFor();
  await button("Reuse agent").click();
  await dialog.getByText(/Orca may use its active account/).waitFor();
  // Ducky switches Orca to the account of the agent, so the form says it, also while Details is closed.
  await page.goto("about:blank");
  await page.goto(base + "/#open/Agent%3Aorca-known");
  await button("Reuse agent").click();
  await dialog.getByText(/that you start there by hand/).waitFor();
  await fits();
  await page.screenshot({ path: output + "/account-reuse.png" });

  // A run outside a project asks the server where it starts.
  await page.goto("about:blank");
  await page.goto(base + "/#open/Task%3A43");
  await button("Start").click();
  await openDetails(dialog);
  await provider.selectOption("claude");
  await field.selectOption("work");
  server.changed = false;
  await button("Start run").click();
  await page.locator(".toast").getByText("Run started").waitFor();
  assert.deepEqual([sent.at(-1).type, sent.at(-1).account], ["start", "work"]);
  assert.equal(sent.at(-1).sourceId, source.id);

  // The demo has two accounts, a third that is signed out, and a project with a default.
  await open("/?demo#projects/browser");
  await provider.selectOption("claude");
  assert.equal(await field.inputValue(), "claude");
  assert.equal(await field.locator("option:enabled").count(), 2);
  assert.deepEqual(await field.locator("option:disabled").allInnerTexts(), [
    "Choose an account",
    "Claude (Side projects) · Signed out",
  ]);
  await open("/?demo#projects/notes");
  await provider.selectOption("claude");
  assert.equal(await field.inputValue(), "");
  assert.ok(await button("Create bot").isDisabled());
  console.log("forms never choose an account for the user");
} catch (error) {
  await showFailure(browser, "accounts");
  throw error;
} finally {
  await browser.close();
  await close();
}
