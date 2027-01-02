import assert from "node:assert/strict";
import { botsOf } from "../shared/bots.ts";
import { outcomeOf } from "../shared/follow.ts";
import { firstStart } from "../shared/follow-start.ts";
import { teamId } from "../shared/schema/team.ts";
import { withServices } from "../shared/services.ts";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { press, teamOf, touchable } from "./lib/team.mjs";
import { areaViewsOf, viewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";
import { toolList } from "./lib/tools.mjs";

const starts =
  "After you start a bot, the workflow opens the pull request, starts 2 reviews, asks for the fix of the findings, and starts a final check by itself. You merge.";

// Several projects start to follow at once, each with its own choices.
const several = proveDemo(async (demo) => {
  const { map, dialog, button, narrow, wide } = demo;
  const parts = teamOf(demo);
  const { answer, bot, effect, followers, following, line, closed } = parts;
  const { openTab, openTeam, question, start, toast } = parts;
  await button("Teams").click();
  const follow = map.getByRole("button", { name: "Choose a team" });
  assert(await follow.isDisabled());
  const android = "Android (Browser, Improve the layout on tablets)";
  await map.getByLabel(new RegExp("^" + android.split(" (")[0])).check();
  await map.getByLabel(/^Notes/).check();
  await follow.click();
  const [app, notes] = [start(android), start("Notes")];
  // Each bot of My team takes the place of one of its kind.
  await app
    .getByText("This repository belongs to example, and not to your GitHub")
    .waitFor();
  await app.getByText("posted as sample-owner, and everyone can").waitFor();
  const builder = line(app, "Builder");
  await builder.getByText("Takes the place of Implementer").waitFor();
  await builder.getByText("Name: Implementer → Builder").waitFor();
  const [reader, keeper] = ["Reader", "Keeper"].map((name) => line(app, name));
  await keeper.getByText("New in this project").waitFor();
  // Two bots of one kind change places.
  const takes = (one) => one.getByText("Takes the place of Reviewer");
  for (const [to, from] of [
    [keeper, reader],
    [reader, keeper],
  ]) {
    await to.getByLabel("Which bot is it here?").selectOption("Reviewer");
    await takes(to).waitFor();
    await from.getByText("New in this project").waitFor();
  }
  await line(notes, "Builder").getByText("New in this project").waitFor();
  await app.getByText(/^Only in this project, as now: .*Architect/).waitFor();
  await notes
    .getByText("Helper uses Orca, which does not have this project.")
    .waitFor();
  await viewsOf(demo)("several");
  await narrow();
  await touchable(dialog.locator(".follow-choice label, .team-buttons button"));
  await wide();
  // It can take the place of another one of its kind, and a bot can stay as it is.
  const which = builder.getByLabel("Which bot is it here?");
  const [first, second] = await which.locator("option").allInnerTexts();
  await which.selectOption({ label: second });
  // The option also says the kind.
  const [name] = second.split(" · ");
  await builder.getByText(`Takes the place of ${name}`).waitFor();
  await which.selectOption({ label: first });
  await line(app, "Reader").getByLabel("Keep for this project").check();
  await line(app, "Workflow").getByLabel("Keep for this project").check();
  await line(notes, "Judge").getByLabel("Leave it out").check();
  await button("Follow in 2 projects").click();
  await toast.getByText("2 projects follow My team").waitFor();
  await closed();
  assert.equal(await question.count(), 0);
  await openTeam();
  assert.equal(await followers.count(), 4);
  await followers
    .filter({ hasText: "Android" })
    .getByText("Its own: Reader and workflow")
    .waitFor();
  await followers
    .filter({ hasText: "Notes" })
    .getByText("Left out: Judge")
    .waitFor();

  // A planned agent of the bot that became Builder is still there.
  await bot("Builder").click();
  await button("Delete").click();
  await effect(android)
    .getByText(/^The planned agent of “.*” keeps its settings\.$/)
    .waitFor();
  await effect(android)
    .getByText(/^The plan that waits for your answer needs it for “.*”\./)
    .waitFor();
  await viewsOf({ ...demo, dialog: question })("needed");
  await answer("Cancel").click();
  await openTab("notes");
  await following.getByText("This project follows").waitFor();
  assert.equal(await bot("Judge").count(), 0);
  await bot("Builder").waitFor();
  assert.equal(await map.getByText("Ducky suggests these three").count(), 0);
});

// What a project must decide first, and what a merge by Ducky says.
const careful = proveDemo(async (demo) => {
  const { map, dialog, button } = demo;
  const { answer, bots, line, openTab, question, start, closed } = teamOf(demo);
  // Another kind of bot has the name of one of My team.
  await openTab("recipes");
  await button("Use as a team").waitFor();
  await button("Choose a team").click();
  const send = dialog.getByRole("button", { name: "Follow My team" });
  const recipes = start("Recipes");
  await recipes.getByText("Recipes has two bots with the name Sage.").waitFor();
  assert(await send.isDisabled());
  await line(recipes, "Sage").getByLabel("Leave it out").check();
  await recipes.getByText("has two bots").waitFor({ state: "hidden" });
  await send.click({ trial: true });
  await button("Cancel").click();
  await closed();

  // Here the Chief of Staff merges after the final check, which is off.
  await openTab("plants", "workflow");
  const { onOff, toggle } = workflowIn(demo.page);
  await toggle.click();
  await onOff("Off");
  await openTab("plants");
  const count = await bots.count();
  await button("Choose a team").click();
  await start("Plants").getByText("Ducky will merge here after").waitFor();
  const merges = dialog.getByText(/Ducky merges after the final check\.$/);
  await merges.waitFor();
  await line(start("Plants"), "Workflow")
    .getByLabel("Keep for this project")
    .check();
  await dialog.getByText("Ducky will merge").waitFor({ state: "hidden" });
  // Its own workflow is off, so nothing merges by itself.
  await merges.waitFor({ state: "hidden" });
  await dialog.getByText(/You merge\.$/).waitFor();
  await viewsOf(demo)("one");
  await send.click();
  await closed();
  assert.equal(await question.count(), 0);
  assert((await bots.count()) >= count);
  await button("Stop following").click();
  await answer("Stop following").click();
  await button("Choose a team").waitFor();
});

// Add project, for each owner and each state of the folder.
const adding = proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, pickFolder } = demo;
  const { narrow, wide, remove, nav, tabs } = demo;
  const { answer, bot, bots, closed, followers, following } = teamOf(demo);
  const { openTeam, question, toast } = teamOf(demo);
  const views = viewsOf(demo);
  const says = (text) => dialog.getByText(text).first().waitFor();
  const never = (text) =>
    dialog.getByText(text).first().waitFor({ state: "hidden" });
  const group = dialog.getByRole("group", { name: "Bots", exact: true });
  const picked = (name) => dialog.getByRole("checkbox", { name });
  const add = button("Add");
  const open = async (folder) => {
    await nav.getByRole("button", { name: "Projects", exact: true }).click();
    await button("Add project").click();
    await pickFolder(folder);
  };

  // The team that was chosen last for this owner, and the form says all of it while the line is
  // closed.
  await open("pantry");
  await group.getByText("Follow My team").first().waitFor();
  await says("You chose My team last for a repository of sample-owner.");
  await says("Codex in Paseo: Codex");
  await says("Each later change of My team changes this project too.");
  await says(starts);
  await says(
    "Reviews are posted as sample-owner, and only people with access to this repository can read them.",
  );
  await says("Keeper reviews only when a changed file is in its list.");
  await says("*.sql");
  await says("It starts no agent and changes no file of the project.");
  await views("add-own");
  await button("Change bots").click();
  await picked("Judge").uncheck();
  await says("“Final check” loses Judge, becomes empty");
  await narrow();
  await touchable(dialog.locator(".picked-bot"));
  await wide();
  await add.click();
  await toast.getByText("Project linked, and it follows My team").waitFor();
  await tabs.getByText("Team").click();
  await following.getByText("Left out of this project").waitFor();
  await bot("Builder").waitFor();
  assert.equal(await bot("Judge").count(), 0);
  await tabs.getByText("Workflow").click();
  const { line, onOff } = workflowIn(page);
  await onOff("On");
  await line("Merge").open();
  await line("Merge").choice("Who merges?").is("You");
  await openTeam();
  await followers.filter({ hasText: "pantry" }).waitFor();

  // A folder that is only in Paseo: Helper waits for Orca, and the others are there.
  await open("bakery");
  await says("Helper uses Orca, which does not have this project.");
  await views("add-waiting");
  await button("Change agents").click();
  await dialog.getByLabel(/^Orca/).check();
  await never("Helper uses Orca");
  await dialog.getByLabel(/^Orca/).uncheck();
  await says("Helper uses Orca");
  await add.click();
  await closed();
  await tabs.getByText("Team").click();
  await following.getByText("Not here yet. Helper uses Orca").waitFor();
  assert.equal(await bots.count(), 5);
  // The choice that it has already changes nothing, so Ducky asks nothing.
  await tabs.getByText("Workflow").click();
  const final = line("Final check");
  await final.open();
  const fixes = "Who fixes a failed CI?";
  await final.bot("The bot that wrote the code", fixes).click();
  // Time enough for the demo to answer a change.
  await page.clock.runFor(2000);
  assert.equal(await question.count(), 0);
  assert.equal(await toast.getByText("Workflow saved").count(), 0);
  await final.bot("Builder", fixes).click();
  await question.waitFor();
  await answer("Cancel").click();

  // Another owner has the team of its last project, and the owner can want none.
  await open("garden");
  await says("You chose My team last for a repository of example.");
  await views("add-other");
  await button("Change bots").click();
  await dialog.getByLabel("Follow My team").check();
  await says("posted as sample-owner, and everyone can read them.");
  for (const name of ["Builder", "Reader", "Keeper", "Judge", "Sage", "Helper"])
    await picked(name).uncheck();
  await says("Choose at least one bot, or No team.");
  assert(await add.isDisabled());
  await dialog.getByLabel("No team").check();
  await never("Reviews are posted");
  await add.click();
  await toast.getByText("Demo · Project linked", { exact: true }).waitFor();
  await tabs.getByText("Team").click();
  await map.getByText("This project has no bots yet.").waitFor();

  // Nothing says which of the teams a folder without a code service is for.
  await open("scratch");
  await says("This folder has no code service that says whose it is.");
  await group.getByText("No team").first().waitFor();
  await add.click({ trial: true });
  await views("add-unchecked");
  await page.keyboard.press("Escape");

  // A project that left Ducky still has its bots, and does not follow by itself.
  await nav.getByRole("button", { name: "Projects", exact: true }).click();
  await remove("poems");
  await dialog.getByText("does not follow My team").waitFor();
  await shot("remove-following");
  await button("Confirm removal").click();
  await closed();
  await open("poems");
  await group.getByText("Keeps its 6 bots").waitFor();
  await says("They stay as they are, with their workflow");
  assert.equal(await button("Change bots").count(), 0);
  await shot("add-kept");
  await add.click();
  await closed();
  await map.getByText("poems", { exact: true }).click();
  await tabs.getByText("Team").click();
  assert.equal(await bots.count(), 6);
  await button("Choose a team").waitFor();
  assert.equal(await following.count(), 0);
});

// The keyboard is enough to start.
const keyboard = proveDemo(async (demo) => {
  const { page, map, dialog, button, tabs } = demo;
  const { bot, card, closed, followers, following, line, start } = teamOf(demo);
  await button("Teams").focus();
  await page.keyboard.press("Enter");
  await press(map.getByLabel(/^Notes/), { use: "Space" });
  await press(map.getByRole("button", { name: "Choose a team" }));
  // The arrows change the choice of one bot.
  const judge = line(start("Notes"), "Judge");
  await press(judge.getByLabel("Use My team"), { use: "ArrowRight" });
  assert(await judge.getByLabel("Leave it out").isChecked());
  await press(dialog.getByRole("button", { name: "Follow My team" }));
  await closed();
  await press(card("My team"), { go: "Shift+Tab" });
  await followers.filter({ hasText: "Left out: Judge" }).nth(1).waitFor();

  await press(button("Projects").first(), { go: "Shift+Tab" });
  await press(map.getByRole("button", { name: "Add project" }));
  await press(
    dialog.getByRole("button", { name: /^garden Git repository/ }).first(),
  );
  await press(button("Change bots"));
  // The arrows go through the teams and No team.
  await press(dialog.getByLabel("Follow My team"), { use: "ArrowLeft" });
  assert(await dialog.getByLabel("No team").isChecked());
  await page.keyboard.press("ArrowRight");
  assert(await dialog.getByLabel("Follow My team").isChecked());
  await press(dialog.getByRole("checkbox", { name: "Sage" }), { use: "Space" });
  await press(button("Add"));
  await closed();
  await press(tabs.getByRole("button", { name: /^Team/ }));
  await following.getByText("This project follows").waitFor();
  assert.equal(await bot("Sage").count(), 0);
});

const [root, other] = ["/work/own", "/work/other"];
const ids = [
  "11111111-1111-4111-8111-111111111111",
  "22222222-2222-4222-8222-222222222222",
];

// A server that remembers, and that fails when the proof wants it.
async function serve(page) {
  const names = { [root]: "own", [other]: "other" };
  const first = bot(teamId, "First", {
    ...{ kind: "reviewer", comments: true, instructions: "Read all." },
  });
  const second = bot(teamId, "Second", { instructions: "Write little." });
  const server = { sent: [], first, second, changes: 0 };
  const overview = {
    ...{ agents: [], tasks: [], prs: [], errors: {} },
    ...{ bots: [first, second], sources: [], projects: [] },
    follows: [],
    teams: [{ id: teamId, name: "My team" }],
    limits: { running: 3, projects: [{ sourceId: teamId, reviewers: 5 }] },
    workflows: {
      ...{ runs: [], rules: [], places: [], merging: [], answering: [] },
      saved: [
        {
          ...{ sourceId: teamId, on: true, openPR: true, fix: "author" },
          review: [first.id],
        },
      ],
    },
  };
  server.overview = overview;
  const facts = {
    isHere: (id) => overview.sources.some((s) => s.id === id),
    nameOf: (id) => names[id],
    repositoryOf: (id) => "someone/" + names[id],
    unusable: (_, { name }) =>
      server.unusable === name
        ? { why: `The account of ${name} is signed out.` }
        : undefined,
  };
  server.add = (sourceId) => {
    if (facts.isHere(sourceId)) return;
    const name = names[sourceId];
    overview.sources = [
      ...overview.sources,
      {
        ...{ id: sourceId, name, repository: "someone/" + name },
        ...{ orchestrators: ["paseo"], workspaceCount: 1 },
        workspaces: [{ id: sourceId, name: "Base" }],
      },
    ];
    overview.projects = [
      ...overview.projects,
      withServices({
        ...{ id: ids[sourceId === root ? 0 : 1], name, sourceId },
        ...{ workspaceId: sourceId, workspaceName: "Base" },
        ...{ repository: "someone/" + name, tasks: { tracker: "github" } },
      }),
    ];
  };
  const save = ({ bots, follows, limits, teams, workflows }) => {
    Object.assign(overview, { bots, follows, limits, teams, workflows });
    server.changes++;
  };
  // Both projects follow since before.
  server.follow = () => {
    for (const sourceId of [root, other]) server.add(sourceId);
    const projects = [root, other].map((id) =>
      firstStart(id, teamId, overview),
    );
    save(
      outcomeOf({ type: "follow", team: teamId, projects }, overview, facts)
        .after,
    );
    server.changes = 0;
  };
  // Another device, or an older version, changes a bot of My team.
  server.write = ({ id }, instructions) => {
    overview.bots = overview.bots.map((b) =>
      b.id === id ? { ...b, instructions } : b,
    );
  };
  function answerTeam(value) {
    const outcome = outcomeOf(value, overview, facts);
    if ("problem" in outcome)
      return [{ error: outcome.problem }, outcome.status];
    const { after, asks, projects, seen } = outcome;
    if (asks && value.seen !== seen) {
      const changed = value.seen ? true : undefined;
      return [{ confirm: { seen, changed, projects } }];
    }
    if (JSON.stringify(after) !== JSON.stringify(overview)) save(after);
    const { bots, follows, limits, teams, workflows } = overview;
    const { runs: _, ...work } = workflows;
    return [{ saved: { bots, follows, limits, teams, workflows: work } }];
  }
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const answer = (json, status = 200) => route.fulfill({ json, status });
    if (request.method() === "POST") {
      const value = request.postDataJSON();
      server.sent.push([pathname, value]);
      if (pathname === "/api/page/add-project") {
        server.add(root);
        return answer({ project: overview.projects[0] });
      }
      await server.held?.promise;
      if (server.refused) return answer({ error: server.refused }, 409);
      const answered = answerTeam(value);
      return server.lost ? route.abort() : answer(...answered);
    }
    if (pathname === "/api/page/folders")
      return answer({
        ...{ id: "/work", name: "~/work" },
        folders: [{ id: root, name: "own", git: true, added: false }],
      });
    if (pathname === "/api/page/folder")
      return answer({
        ...{ id: root, name: "own", repository: "someone/own" },
        added: facts.isHere(root),
        tools: [
          { id: "paseo", known: facts.isHere(root) },
          { id: "orca", known: false, problem: "Orca is not installed." },
        ],
        workspaces: overview.sources[0]?.workspaces ?? [],
        links: overview.projects.map((p) => ({ ...p, gone: false })),
      });
    if (/^.api.page.(folder-)?commenter$/.test(pathname)) {
      await server.owner?.promise;
      return answer({ account: "Someone", audience: "public" });
    }
    if (pathname === "/api/page/accounts")
      return answer({ accounts: [{ id: "one", name: "One", usable: true }] });
    if (pathname === "/api/page/tools") return answer(toolList);
    if (pathname === "/api/page/models")
      return answer([
        { id: "sample-model", model: "Sample", thinkingOptionIds: ["low"] },
      ]);
    if (server.silent && pathname === "/api/page/overview")
      return route.abort();
    if (/costs|results/.test(pathname)) return route.abort();
    return answer(overview);
  });
  return server;
}

const teamRequests = ({ sent }) =>
  sent.flatMap(([path, value]) =>
    path === "/api/page/change-team" ? value : [],
  );

const textOf = ({ overview }, sourceId, name) =>
  botsOf(overview.bots, sourceId).find((b) => b.name === name).instructions;

// Another device changes My team between the question and the click.
const meanwhile = prove(async (tools) => {
  const { page, base, dialog, button } = tools;
  const { answer, bot, effect, question } = teamOf(tools);
  const server = await serve(page);
  server.follow();
  await page.goto(base + "/#teams/my-team");
  await bot("First").click();
  await button("Change").click();
  await dialog.getByLabel("Name").fill("Early");
  await button("Save bot").click();
  await effect("other and own").getByText("Name: First → Early").waitFor();
  server.write(server.second, "Write nothing.");
  await answer("Update 2 projects").click();
  await question.getByText("This is different from what you saw").waitFor();
  await effect("other and own").getByText("Second changes.").waitFor();
  assert.equal(server.changes, 0);
  await viewsOf({ ...tools, dialog: question })("changed");
  await answer("Update 2 projects").click();
  await question.waitFor({ state: "hidden" });
  assert.equal(server.changes, 1);
  for (const sourceId of [root, other])
    assert.equal(textOf(server, sourceId, "Second"), "Write nothing.");
  await bot("Early").waitFor();

  // Only Ducky knows about the accounts, so it says what waits before it saves.
  server.unusable = "Early";
  await bot("Early").click();
  await button("Change").click();
  await dialog.getByLabel("Model").selectOption("sample-model");
  await button("Save bot").click();
  await answer("Update 2 projects").click();
  await effect("other and own")
    .getByText(
      "The account of Early is signed out. Until then, it keeps its last setup here.",
    )
    .waitFor();
  assert.equal(server.changes, 1);
  await answer("Update 2 projects").click();
  await question.waitFor({ state: "hidden" });
  assert.equal(server.changes, 2);
});

// The answer is lost after the change. Sent again, it changes nothing more.
const lost = prove(async (tools) => {
  const { page, base, dialog, button } = tools;
  const { answer, bot, question, closed } = teamOf(tools);
  const server = await serve(page);
  server.follow();
  await page.goto(base + "/#teams/my-team");
  await bot("Second").click();
  await button("Change").click();
  await dialog.getByLabel("Instructions of this bot").fill("Write less.");
  await button("Save bot").click();
  server.lost = true;
  server.silent = true;
  // Nothing closes while the request runs.
  server.held = Promise.withResolvers();
  await answer("Update 2 projects").click();
  await page.keyboard.press("Escape");
  await question.waitFor();
  assert(await answer("Cancel").isDisabled());
  server.held.resolve();
  await question.getByText("It never makes the same change twice.").waitFor();
  await viewsOf({ ...tools, dialog: question })("lost");
  assert.equal(server.changes, 1);
  server.lost = false;
  await answer("Update 2 projects").click();
  await closed();
  assert.equal(server.changes, 1);
  assert.equal(textOf(server, root, "Second"), "Write less.");
  server.silent = false;

  // The same for a bot that goes away.
  await bot("Second").click();
  await button("Delete").click();
  server.lost = true;
  await answer("Update 2 projects").click();
  await question.getByText("It never makes the same change twice.").waitFor();
  server.lost = false;
  await answer("Update 2 projects").click();
  await question.waitFor({ state: "hidden" });
  await bot("Second").waitFor({ state: "hidden" });
  assert.equal(server.changes, 2);
  assert.equal(botsOf(server.overview.bots, root).length, 1);
});

// An older version of Ducky changed My team, and it does not know who follows.
const behind = prove(async (tools) => {
  const { page, base, map, button } = tools;
  const { answer, effect, followers, following, openTeam, question } =
    teamOf(tools);
  const server = await serve(page);
  server.follow();
  server.write(server.second, "Write more.");
  await page.goto(base + "/#projects/" + ids[0]);
  await map.getByRole("heading", { level: 1, name: "own" }).waitFor();
  await page.evaluate((id) => (location.hash = `projects/${id}/team`), ids[0]);
  await following.getByText("did not get it yet").waitFor();
  await following.getByText("Second changes.").waitFor();
  await areaViewsOf(tools)("behind", following);
  await openTeam();
  assert.equal(
    await followers.getByText("did not get the last change").count(),
    2,
  );
  await button("Update").click();
  await effect("other and own").getByText("Second changes.").waitFor();
  await answer("Update 2 projects").click();
  await question.waitFor({ state: "hidden" });
  assert.equal(textOf(server, root, "Second"), "Write more.");
  await followers.getByText("did not get").first().waitFor({ state: "hidden" });
});

// The project was added, and then it could not follow.
const halfway = prove(async (tools) => {
  const { page, base, map, dialog, button } = tools;
  const { bots, following, toast, closed } = teamOf(tools);
  const says = (text) => dialog.getByText(text).first().waitFor();
  const server = await serve(page);
  const open = async () => {
    await page.goto(base + "/#projects");
    await button("Add project").click();
    await dialog.getByRole("button", { name: /^own Git repository/ }).click();
  };

  // Add waits for the owner of the repository, unless the owner of Ducky chose.
  server.owner = Promise.withResolvers();
  await open();
  await says("Checking whose repository this is…");
  assert(await button("Add").isDisabled());
  await tools.shot("add-checking");
  await button("Change bots").click();
  await dialog.getByLabel("No bots for now").check();
  assert(await button("Add").isEnabled());
  const known = page.waitForResponse(/folder-commenter/);
  server.owner.resolve();
  await known;
  // The answer changes nothing that was chosen, and its reason is for the other choice.
  const reason = dialog.getByText("This repository belongs to your GitHub");
  assert(await dialog.getByLabel("No bots for now").isChecked());
  assert.equal(await reason.count(), 0);
  await dialog.getByLabel("Follow My team").check();
  await reason.waitFor();

  server.refused = "Paseo does not answer.";
  server.held = Promise.withResolvers();
  await button("Add").click();
  await button("Adding…").waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor();
  server.held.resolve();
  await says("It does not follow My team yet.");
  await says("Paseo does not answer.");
  await viewsOf(tools)("half-added");
  server.refused = undefined;
  await button("Try again").click();
  await closed();
  await map.getByRole("heading", { level: 1, name: "own" }).waitFor();
  // No second project, and the same request.
  const added = server.sent.filter(
    ([path]) => path === "/api/page/add-project",
  );
  assert.equal(added.length, 1);
  const [one, two] = teamRequests(server);
  assert.deepEqual(two.projects, one.projects);
  await page.evaluate((id) => (location.hash = `projects/${id}/team`), ids[0]);
  await following.getByText("This project follows").waitFor();
  assert.equal(await bots.count(), 2);
  assert.equal(await toast.getByText("does not follow").count(), 0);
});

// The dialog closes before the project can follow.
const closed = prove(async (tools) => {
  const { page, base, dialog, button } = tools;
  const { toast, closed } = teamOf(tools);
  const server = await serve(page);
  await page.goto(base + "/#projects");
  await button("Add project").click();
  await dialog.getByRole("button", { name: /^own Git repository/ }).click();
  await dialog.getByText("This repository belongs to your").waitFor();
  server.refused = "Paseo does not answer.";
  server.held = Promise.withResolvers();
  await button("Add").click();
  await button("Adding…").waitFor();
  await page.evaluate(() => (location.hash = "agents"));
  await closed();
  server.held.resolve();
  await later(
    toast.getByText(
      "The project is in Ducky, but it does not follow My team. Paseo does not answer.",
    ),
  );
  assert.equal(new URL(page.url()).hash, "#agents");
});

// The owner leaves while the projects of a team stop to follow, and the second one fails.
const partly = prove(async (tools) => {
  const { page, base, button } = tools;
  const { toast, closed } = teamOf(tools);
  const server = await serve(page);
  server.follow();
  await page.goto(base + "/#teams/my-team");
  await button("Delete").click();
  server.held = Promise.withResolvers();
  await button("Stop following").click();
  await button("Stopping…").waitFor();
  await page.evaluate(() => (location.hash = "agents"));
  await closed();
  const { held } = server;
  server.held = Promise.withResolvers();
  held.resolve();
  while (teamRequests(server).length < 2) await page.waitForTimeout(50);
  server.refused = "Paseo does not answer.";
  server.held.resolve();
  await later(
    toast.getByText(
      "1 of 2 projects stopped following My team. The next one did not: Paseo does not answer.",
    ),
  );
  assert.equal(server.changes, 1);
  assert.equal(new URL(page.url()).hash, "#agents");
});

await Promise.all([several, careful, adding, keyboard]);
await Promise.all([meanwhile, lost, behind, halfway, closed, partly]);
console.log(
  "projects start to follow My team, and no change is lost or made twice",
);
