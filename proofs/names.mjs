import assert from "node:assert/strict";
import { chatRequest } from "../shared/schema/chats.ts";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { noteIn, tryAgain } from "./lib/clicks.mjs";
import { later, pairedDevice } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";
import { areaViewsOf, useTheme, viewsOf } from "./lib/views.mjs";

const takeName = "Use the name of the teammate";

const parts = ({ page, map, dialog, button }) => {
  const title = "b > span:first-child";
  const session = (name) =>
    map.locator(".session").filter({
      has: page.locator(title, { hasText: new RegExp(`^${name}$`) }),
    });
  return {
    session,
    titles: () => map.locator(".session " + title).allInnerTexts(),
    openSession: async (name) => {
      await session(name).locator(".row").click();
      await dialog.getByRole("heading", { name }).waitFor();
    },
    // Opens the menu of a conversation, and returns its entries.
    async menu(name) {
      await button("Change the conversation with " + name).click();
      const entries = map.locator(".menu button");
      await entries.first().waitFor();
      return entries;
    },
    take: dialog.getByRole("button", { name: takeName }),
    says: (text) => dialog.getByText(text).waitFor(),
    toast: page.locator(".toast"),
  };
};

// Each agent that Ducky starts has its task and its bot in its name, and a conversation
// has the name of its teammate.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, tabs, shot } = demo;
  const { narrow, wide, fits } = demo;
  const { session, titles, openSession, menu, take, says, toast } = parts(demo);
  const views = viewsOf(demo);
  const areaViews = areaViewsOf(demo);
  // The demo as it was.
  const agentsOf = async (project) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/" + project);
    await tabs.getByText("Team").click();
    await map.locator(".session").first().waitFor();
    // The finished ones are folded.
    const fold = map.locator(".finished-agents summary");
    if (await fold.count()) await fold.click();
  };
  const rename = async (from, to) => {
    await map.locator(".row.bot").filter({ hasText: from }).first().click();
    await button("Change").click();
    await dialog.getByLabel("Name").fill(to);
    await button("Save bot").click();
    await dialog.waitFor({ state: "hidden" });
  };
  const other =
    "Its name in Orca is “Plan the next release”, not “Release planner”.";

  await agentsOf("browser");
  assert.deepEqual((await titles()).sort(), [
    "Add shortcuts to the… · Designer",
    "Add shortcuts to the… · Guardian",
    "Add shortcuts to the… · Implementer",
    "Assistant",
    "Chief of Staff",
    "Fix native input focus… · Reviewer",
    "Latest downloads shortcut",
    "Plan the next release",
    "Restore focus on reopen",
  ]);
  await areaViews("agents", map);
  // The step of a workflow has the number of its issue, and nobody shares a name.
  await agentsOf("recipes");
  const ofIssue = (await titles()).filter((t) => t.startsWith("#32"));
  assert.deepEqual(ofIssue.sort(), [
    "#32 · Cook",
    "#32 · Stopwatch",
    "#32 · Taster",
  ]);
  await agentsOf("notes");
  // Without a bot, what it does takes its place.
  await session("#12 · Write the code").waitFor();

  // The menu offers the name only where it differs.
  await agentsOf("browser");
  const same = await menu("Assistant");
  assert(!(await same.allInnerTexts()).includes(takeName));
  await page.keyboard.press("Escape");
  await (await menu("Release planner")).getByText(takeName).click();
  await says(other);
  await views("dialog");
  await useTheme(page, "dark");
  await take.click();
  await toast.getByText("Conversation renamed in Orca").waitFor();
  await dialog.waitFor({ state: "hidden" });
  await session("Release planner").waitFor();
  assert.equal(await session("Plan the next release").count(), 0);
  const after = await menu("Release planner");
  assert(!(await after.allInnerTexts()).includes(takeName));
  await page.keyboard.press("Escape");
  await map
    .getByRole("button", { name: "Release planner", exact: true })
    .click();
  await toast.getByText("Look for “Release planner”.").waitFor();

  // The panel of its agent has the same button, and stays open. Here on a phone.
  await agentsOf("browser");
  await narrow();
  await openSession("Plan the next release");
  await says(other);
  assert(await fits(dialog));
  await shot("panel-phone");
  await take.click();
  await dialog.getByRole("heading", { name: "Release planner" }).waitFor();
  assert.equal(await take.count(), 0);
  assert.equal(await dialog.getByText("Its name in").count(), 0);
  await shot("panel-after-phone");
  await wide();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });

  // A teammate gives its new name to a conversation that had the earlier one.
  await rename("Release planner", "Release guide");
  await session("Release guide").waitFor();
  await agentsOf("browser");
  await rename("Release planner", "Release guide");
  await session("Plan the next release").getByText("Release guide").waitFor();
  assert.equal(await session("Release guide").count(), 0);
  // The agents of tasks keep theirs.
  await rename("Implementer", "Builder");
  await session("Add shortcuts to the… · Implementer")
    .getByText("Builder", { exact: true })
    .waitFor();

  // The tool did not take the name.
  await openSession("Latest downloads shortcut");
  await says(
    "Its name was not set in Orca. Look for “Latest downloads shortcut” there.",
  );
  assert.equal(await take.count(), 0);
  await views("unnamed");
});

// What the page sends, and what it says when the tool keeps the other name.
await prove(async (tools) => {
  const { page, base, map, dialog, button, tabs } = tools;
  const { openSession, menu, take, says, toast } = parts(tools);
  const views = viewsOf(tools);
  const { synthetic, scoped, projectId } = await answerProject(page);
  const guide = bot("p1", "Guide", { kind: "assistant" });
  synthetic.bots.push(guide);
  const agent = {
    ...synthetic.agents[0],
    ...{ id: "talk", title: "Older name", status: "idle", chat: projectId },
    ...{ orchestrator: "orca", canOpen: true, canStop: false, url: undefined },
    workspace: { id: "p1", name: "Main checkout" },
    taskLinks: undefined,
  };
  synthetic.agents = scoped.agents = [agent];
  const chat = {
    ...{ id: crypto.randomUUID(), projectId, botId: guide.id },
    ...{ orchestrator: "orca", agentId: agent.id, state: { kind: "open" } },
  };
  synthetic.chats = [chat];
  const requests = [];
  const answers = [];
  await page.route("**/api/page/chat", (route) => {
    requests.push(chatRequest.parse(route.request().postDataJSON()));
    const answer = answers.shift();
    return answer ? route.fulfill(answer) : route.abort();
  });
  const visit = async (from = base) => {
    await page.goto("about:blank");
    await page.goto(from + "/#projects/" + projectId);
    await map.locator(".project-chat").first().waitFor();
  };
  const choose = async () =>
    (await menu("Guide")).getByText(takeName, { exact: true }).click();

  await visit();
  await choose();
  await says("Its name in Orca is “Older name”, not “Guide”.");
  const refusal =
    "Orca did not change the name. Update Orca, or rename the tab there.";
  answers.push({ status: 502, json: { error: refusal } });
  await take.dblclick();
  await dialog.waitFor({ state: "hidden" });
  await noteIn(map).getByText(refusal).waitFor();
  await tryAgain(page);
  await noteIn(dialog).getByText(refusal).waitFor();
  await views("refused");
  // Without an answer, the same request can go again.
  await take.click();
  await noteIn(map).getByText("Ducky gave no answer about Guide").waitFor();
  await tryAgain(page);
  await take.waitFor();
  await views("no-answer");
  answers.push({ json: { ok: true } });
  await take.click();
  await dialog.waitFor({ state: "hidden" });
  await toast.getByText("Conversation renamed in Orca").waitFor();
  const request = { type: "name", id: chat.id, projectId };
  assert.deepEqual(requests, [request, request, request]);

  // The panel stays, without the button, although the title is still the earlier one.
  await visit();
  await tabs.getByText("Team").click();
  await openSession("Older name");
  answers.push({ json: { ok: true } });
  await take.click();
  await toast.getByText("Conversation renamed in Orca").waitFor();
  await dialog.getByRole("heading", { name: "Older name" }).waitFor();
  assert.equal(await take.count(), 0);
  assert.equal(await dialog.getByRole("alert").count(), 0);
  assert.deepEqual(requests.slice(3), [request]);
  agent.title = "Guide";
  await later(dialog.getByRole("heading", { name: "Guide" }), {
    within: 40000,
  });

  // Another device says which title to look for: the new one after the next refresh.
  agent.title = "Older name";
  const device = await pairedDevice(page, base);
  await visit(device);
  await map.getByRole("button", { name: "Guide", exact: true }).click();
  await says(/In Orca, look for “Older name”\./);
  await take.waitFor();
  agent.title = "Guide";
  await later(dialog.getByText(/In Orca, look for “Guide”\./), {
    within: 40000,
  });
  assert.equal(await take.count(), 0);

  // Nobody can take a name from a teammate that is not there, or in a silent tool.
  agent.title = "Older name";
  const never = async (name) => {
    await visit();
    const entries = await (await menu(name)).allInnerTexts();
    assert(!entries.includes(takeName), name);
    await page.keyboard.press("Escape");
    await tabs.getByText("Team").click();
    await openSession("Older name");
    assert.equal(await take.count(), 0, name);
  };
  guide.deleted = true;
  await never("Guide");
  guide.deleted = false;
  guide.kind = "implementer";
  await never("Guide");
  guide.kind = "assistant";
  synthetic.errors = scoped.errors = { orca: "Orca did not answer." };
  await never("Guide");
  synthetic.errors = scoped.errors = {};
  delete chat.botId;
  await visit();
  await button("Change the project chat").click();
  const entries = map.locator(".menu button");
  await entries.first().waitFor();
  assert(!(await entries.allInnerTexts()).includes(takeName));
});
