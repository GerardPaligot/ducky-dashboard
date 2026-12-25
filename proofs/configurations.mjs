import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";

// The form of an agent starts from what the owner saved for the project.
const allProfiles = "Saved for all profiles in this project.";
const investigator = "Saved for Investigator in this project.";
const changed = "Changed for this launch only.";

const choices = async ({ provider, model, reasoning }) => [
  await provider.inputValue(),
  await model.inputValue(),
  await reasoning.inputValue(),
];

await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, field, shot } = demo;
  const { profile, provider, model, reasoning, wide, narrow, fits } = demo;
  const says = (text) => dialog.getByText(text, { exact: true }).waitFor();
  const notes = dialog.getByLabel(/^Instructions/);
  const shared = ["codex", "demo-codex", "low"];
  const own = ["claude", "demo-claude", "high"];
  const task = "/?demo#projects/notes/tasks/";
  const open = async (id) => {
    await page.goto("about:blank");
    await page.goto(base + task + encodeURIComponent("example/notes#" + id));
    await dialog.getByRole("button", { name: "New agent" }).click();
  };
  await open(12);

  // The profile chooses the configuration, and never touches the instructions.
  await says(allProfiles);
  assert.deepEqual(await choices(demo), shared);
  await notes.fill("Keep the change small");
  await reasoning.selectOption("high");
  await says(changed);
  await profile.selectOption("investigator");
  await says(investigator);
  assert.deepEqual(await choices(demo), own);
  assert.equal(await field("Account").inputValue(), "claude-personal");
  assert.equal(await notes.inputValue(), "Keep the change small");
  await shot("saved-dark");
  await page.evaluate(() => (document.documentElement.dataset.theme = "light"));
  await shot("saved-light");
  await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
  await narrow();
  await button("Save for Investigator").scrollIntoViewIfNeeded();
  assert(await fits(dialog));
  await shot("saved-phone");
  await wide();
  // Another account is a change too.
  await field("Account").selectOption("claude");
  await says(changed);
  await profile.selectOption("architect");
  await says(allProfiles);
  assert.deepEqual(await choices(demo), shared);

  // Saved for one profile, then for all of them.
  await reasoning.selectOption("high");
  await button("Save for dstack:architect").click();
  await says("Saved for dstack:architect in this project.");
  await profile.selectOption("auto");
  assert.deepEqual(await choices(demo), shared);
  await profile.selectOption("architect");
  assert.equal(await reasoning.inputValue(), "high");
  await model.selectOption("demo-fast");
  await button("Save for all profiles").click();
  await says(allProfiles + " dstack:architect keeps its own.");
  await narrow();
  await button("Save for all profiles").scrollIntoViewIfNeeded();
  assert(await fits(dialog));
  await shot("both-phone");
  await wide();
  await profile.selectOption("auto");
  await says(allProfiles);
  assert.equal(await model.inputValue(), "demo-fast");

  // A removal uses the next one.
  await profile.selectOption("architect");
  await says("Saved for dstack:architect in this project.");
  await button("Remove saved configuration").click();
  await says(allProfiles);
  assert.equal(await model.inputValue(), "demo-fast");
  await button("Remove saved configuration").click();
  await says("Standard choices.");
  assert.deepEqual(await choices(demo), ["codex", "", ""]);
  assert.equal(await button("Remove saved configuration").count(), 0);
  assert.equal(await notes.inputValue(), "Keep the change small");
  await profile.selectOption("investigator");
  await says(investigator);

  // A plan keeps its own choices, until its profile changes.
  await reasoning.selectOption("medium");
  await dialog.getByLabel("Start later").check();
  await field("Start when").selectOption("task");
  await field("Task to wait for").selectOption("example/notes#13");
  await button("Plan agent").click();
  await dialog.waitFor({ state: "detached" });
  await button("Overview").click();
  await map
    .locator(".row")
    .filter({ hasText: "Sync notes between devices" })
    .filter({ hasText: "When" })
    .click();
  await button("Change").click();
  await says("Choices of this plan.");
  assert.deepEqual(await choices(demo), ["claude", "demo-claude", "medium"]);
  assert.equal(await field("Account").inputValue(), "claude-personal");
  await shot("plan-dark");
  await profile.selectOption("custom");
  await says("Standard choices.");
  await profile.selectOption("investigator");
  await says(investigator);
  assert.equal(await reasoning.inputValue(), "high");

  // The second agent of a comparison has its own.
  await page.goto("about:blank");
  await page.goto(base + task + encodeURIComponent("example/notes#13"));
  await button("Start two agents").click();
  const form = (name) => dialog.getByRole("group", { name, exact: true });
  const a = form("Agent A");
  const b = form("Agent B");
  await a.getByText(allProfiles).waitFor();
  await b.getByText("Standard choices.").waitFor();
  await b.getByLabel("Account").selectOption("claude-personal");
  await b.getByLabel("Model").selectOption("demo-claude");
  await b.getByRole("button", { name: "Save for all profiles" }).click();
  await b.getByText(allProfiles).waitFor();
  assert.equal(await a.getByLabel("Model").inputValue(), "demo-codex");
  await shot("comparison-dark");
  await narrow();
  assert(await fits(dialog));
  await shot("comparison-phone");
});

// Outside the demo: what is saved can be lost, and the server can be slow.
await prove(async (first) => {
  const { page, base, shot } = first;
  const root = "/work/app";
  const id = "11111111-1111-4111-8111-111111111111";
  const work = { id: "work", name: "Work", usable: true };
  const personal = { id: "personal", name: "Personal", usable: true };
  const opus = { id: "opus", model: "Opus", thinkingOptionIds: ["high"] };
  const settings = {
    orchestrator: "paseo",
    account: "personal",
    provider: "claude",
    model: "opus",
    reasoning: "high",
  };
  const saved = (value) => ({
    sourceId: root,
    side: "first",
    profile: "all",
    settings: { ...settings, ...value },
  });
  const usual = () => ({
    configurations: [saved()],
    accounts: [work, personal],
    models: [opus],
    orchestrators: ["paseo", "orca"],
    posts: [],
    snapshots: 0,
  });
  let server = usual();
  const task = {
    id: "42",
    title: "Sample task",
    url: "",
    projects: [{ id: "7", name: "Backlog" }],
  };
  const overview = () => ({
    agents: [],
    prs: [],
    issues: [],
    tasks: [task],
    errors: {},
    csrf: "proof",
    configurations: server.configurations,
    projects: [
      {
        id,
        name: "Backlog",
        repository: "example/app",
        sourceId: root,
        workspaceId: root,
        workspaceName: "Base",
        tasks: { tracker: "asana", kind: "project", id: "7" },
      },
    ],
    sources: [
      {
        id: root,
        orchestrators: server.orchestrators,
        name: "App",
        enabled: true,
        canStart: true,
        repository: "example/app",
        workspaceCount: 1,
        workspaces: [{ id: root, name: "Base" }],
      },
    ],
  });
  const answer = async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      server.posts.push([pathname, body]);
      if (pathname !== "/api/configurations")
        return route.fulfill({
          json: {
            id: "new",
            assignment: {
              ...body,
              status: "started",
              createdAt: "2026-01-01T00:00:00Z",
            },
          },
        });
      await server.saving;
      if (server.refused)
        return route.fulfill({ status: 403, json: { error: server.refused } });
      const { settings, ...key } = body;
      server.configurations = [
        ...server.configurations.filter(
          (c) => c.profile !== key.profile || c.side !== key.side,
        ),
        ...(settings ? [body] : []),
      ];
      return route.fulfill({ json: { ok: true } });
    }
    if (pathname === "/api/models")
      return route.fulfill({ json: server.models });
    if (pathname === "/api/accounts")
      return route.fulfill({
        json: {
          accounts: server.accounts,
          sourceId: root,
          preferred: "work",
        },
      });
    if (pathname.includes("/tasks/"))
      return route.fulfill({ json: { task, prs: [] } });
    if (pathname === "/api/snapshot") {
      server.snapshots++;
      await server.reading;
    }
    return route.fulfill({ json: overview() });
  };
  await page.route("**/api/**", answer);
  await page.clock.install();
  const { dialog, button, field, profile, provider, model, reasoning } = first;
  const { narrow, wide, fits } = first;
  const says = (text) => dialog.getByText(text, { exact: true }).waitFor();
  const open = async (state) => {
    server = { ...usual(), ...state };
    await page.goto("about:blank");
    await page.goto(base + "/#projects/" + id + "/tasks/42");
    await dialog.getByRole("button", { name: "New agent" }).click();
    await dialog.getByText(/Prompt preview/).waitFor();
  };
  const waits = async () => {
    for (const name of ["Launch agent", "Save for all profiles"])
      assert(await button(name).isDisabled(), name);
  };

  // The saved account comes before the default one of the project.
  await open();
  await says(allProfiles);
  assert.equal(await field("Account").inputValue(), "personal");
  await button("Launch agent").click();
  await page.getByText("Agent launched").waitFor();
  const [path, sent] = server.posts[0];
  assert.equal(path, "/api/launch");
  for (const [name, value] of Object.entries(settings))
    assert.equal(sent[name], value, name);

  // A refresh changes no field, even when another device saved something else.
  await open();
  await says(allProfiles);
  await reasoning.selectOption("");
  server.configurations = [saved({ provider: "codex", model: undefined })];
  server.configurations[0].settings.reasoning = undefined;
  const before = server.snapshots;
  await page.clock.runFor(31000);
  assert(server.snapshots > before);
  assert.deepEqual(await choices(first), ["claude", "opus", ""]);
  await profile.selectOption("investigator");
  assert.deepEqual(await choices(first), ["codex", "", ""]);

  // Each lost choice is named, and nothing takes its place.
  for (const [name, accounts, reason] of [
    ["removed", [work], "was removed"],
    ["signed-out", [work, { ...personal, usable: false }], "was signed out"],
  ]) {
    await open({ accounts });
    await says(
      `The selected account ${reason} in Paseo. Choose another account.`,
    );
    assert.equal(await field("Account").inputValue(), "");
    await waits();
    await narrow();
    assert(await fits(dialog));
    await shot("account-" + name + "-phone");
    await wide();
    await field("Account").selectOption("work");
    await says(changed);
    await button("Launch agent").click({ trial: true });
  }
  await open({ models: [{ ...opus, id: "sonnet", model: "Sonnet" }] });
  await says("The model opus is not available any more. Choose another one.");
  assert.equal(await model.inputValue(), "opus");
  await waits();
  await model.selectOption("sonnet");
  await button("Launch agent").click({ trial: true });
  await open({ models: [{ ...opus, thinkingOptionIds: [] }] });
  await says(
    "The reasoning level high is not available for Opus any more. Choose another one.",
  );
  await waits();
  await shot("reasoning-lost-dark");
  await reasoning.selectOption("");
  await button("Launch agent").click({ trial: true });

  // A saved tool that does not answer stays, and the user can leave it.
  await open({
    orchestrators: ["paseo"],
    configurations: [saved({ orchestrator: "orca" })],
  });
  await dialog.getByText(/^Orca is not available for this project/).waitFor();
  assert.equal(await field("Orchestrator").inputValue(), "orca");
  await waits();
  await field("Orchestrator").selectOption("paseo");
  assert.deepEqual(await choices(first), ["claude", "opus", "high"]);
  // The account was one of Orca, so the default one of the project applies.
  assert.equal(await field("Account").inputValue(), "work");
  await button("Launch agent").click({ trial: true });

  // A save that ends after another profile was chosen leaves the form alone.
  let release;
  await open({ saving: new Promise((resolve) => (release = resolve)) });
  await reasoning.selectOption("");
  await button("Save for dstack:auto").click();
  await dialog
    .locator("button:disabled", { hasText: "Save for dstack:auto" })
    .waitFor();
  await profile.selectOption("investigator");
  release();
  await button("Save for Investigator").click({ trial: true });
  await says(allProfiles);
  assert.equal(await reasoning.inputValue(), "high");
  await profile.selectOption("auto");
  await says("Saved for dstack:auto in this project.");
  assert.equal(await reasoning.inputValue(), "");

  // Another profile has the change at once, even when the refresh is slow.
  await open({ configurations: [] });
  await provider.selectOption("claude");
  await model.selectOption("opus");
  const slowly = async (name) => {
    let read;
    server.reading = new Promise((resolve) => (read = resolve));
    const before = server.snapshots;
    await button(name).click();
    while (server.snapshots === before) await page.waitForTimeout(20);
    return read;
  };
  let read = await slowly("Save for all profiles");
  await profile.selectOption("investigator");
  await says(allProfiles);
  assert.deepEqual(await choices(first), ["claude", "opus", ""]);
  read();
  await button("Remove saved configuration").click({ trial: true });
  read = await slowly("Remove saved configuration");
  await profile.selectOption("auto");
  await says("Standard choices.");
  read();

  // A refusal is shown, and the choices stay.
  await open();
  await says(allProfiles);
  server.refused = "Enable this project first.";
  await reasoning.selectOption("");
  await button("Save for dstack:auto").click();
  await says(server.refused);
  assert.equal(await reasoning.inputValue(), "");
  await field("Account").selectOption("work");
  await says(changed);
  await field("Account").selectOption("personal");
  server.refused = undefined;

  // Another browser has it too.
  await button("Save for dstack:auto").click();
  await says("Saved for dstack:auto in this project.");
  const other = await page.context().browser().newPage();
  await other.route("**/api/**", answer);
  await other.goto(base + "/#projects/" + id + "/tasks/42");
  await other.getByRole("button", { name: "New agent" }).last().click();
  await other.getByText("Saved for dstack:auto in this project.").waitFor();
  await other.close();

  // A run from My tasks uses the project of its task.
  server = usual();
  await page.goto("about:blank");
  await page.goto(base + "/#open/Task%3A42");
  await button("Run with dstack").click();
  await says(allProfiles);
  assert.equal(await field("Account").inputValue(), "personal");
  await button("Start run").click();
  await page.getByText("Run started").waitFor();
  assert.equal(server.posts[0][1].account, "personal");
  assert.equal(server.posts[0][1].model, "opus");

  // Without anything saved in the project, this browser's defaults still work.
  await page.evaluate(() =>
    localStorage.setItem(
      "ducky.live.defaults.auto",
      JSON.stringify({ provider: "claude", model: "opus" }),
    ),
  );
  await open({ configurations: [] });
  await says("Defaults saved in this browser.");
  assert.deepEqual(await choices(first), ["claude", "opus", ""]);
  assert.equal(await field("Account").inputValue(), "work");
  await button("Reset defaults").click();
  await says("Standard choices.");
  assert.equal(await provider.inputValue(), "codex");
  assert.equal(await button("Reset defaults").count(), 0);
});
