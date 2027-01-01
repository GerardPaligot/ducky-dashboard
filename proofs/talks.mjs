import assert from "node:assert/strict";
import { talkStart } from "../shared/schema/talks.ts";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { noteIn } from "./lib/clicks.mjs";
import { later, pairedDevice } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";
import { useTheme, viewsOf } from "./lib/views.mjs";

const talked = "Sort the plants by room";
const quiet = "Let a neighbor water the plants";
const merged = "Show the next watering on the icon";
const fresh = "Share a plant with a friend";
const talkTo = "Talk to the Chief of Staff";

const offered = /^(Talk to|Read the conversation|Start another|Starting)/;

const focused = (at) => at.evaluate((el) => el === document.activeElement);

// The row of a task that every step below uses. It is the first one of the line Agents.
function talkTools(tools) {
  const { page, dialog } = tools;
  const talk = dialog.getByRole("region", {
    name: "Conversation with the Chief of Staff",
  });
  const views = viewsOf(tools);
  return {
    talk,
    // What a click on it opens is the panel of its agent.
    row: talk.locator(".session .row"),
    // The buttons that open the conversation or start one.
    offers: talk
      .getByRole("button", { name: offered })
      .or(talk.getByRole("link", { name: offered })),
    says: (text) => talk.getByText(text).waitFor(),
    press: async (target) => {
      await target.focus();
      await page.keyboard.press("Enter");
    },
    async views(name) {
      // A notice would cover the row.
      await later(page.locator(".toast"), { state: "hidden" });
      await talk.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await views(name);
    },
  };
}

// The demo plays the server, so nothing here starts an agent.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, tabs, rows } = demo;
  const { narrow, wide, fits, shot, openLine, openMore } = demo;
  const { talk, row, offers, says, press, views } = talkTools(demo);
  const said = (text) =>
    page.locator(".toast").filter({ hasText: text }).waitFor();
  // With a scene, the demo begins in a later state.
  const visit = async (project, scene = "") => {
    await page.goto("about:blank");
    await page.goto(`${base}/?demo=${scene}#projects/${project}/tasks`);
  };
  const open = async (title) => {
    await rows.getByText(title).click();
    await dialog.getByRole("heading", { name: title }).waitFor();
    // The panel takes the focus after it opens, and then it is back at its top.
    await dialog.locator("button:focus").waitFor();
  };
  const close = async () => {
    await button("Close").click();
    await dialog.waitFor({ state: "detached" });
  };

  // The button opens the conversation, and Decisions has what the owner asked for.
  await visit("plants");
  await open(talked);
  const agents = await openLine("Agents");
  await says("Waits for a message");
  // Its requests are in it, so none of them is another agent.
  assert.equal(
    (await row.innerText()).replace(/\s+/g, " "),
    "Chief of Staff Orca · 2 final checks Waits for a message",
  );
  assert.equal(await row.locator(".bot-picture").count(), 1);
  await agents.getByText("Gardener").first().waitFor();
  assert.equal(
    await agents.getByText("Chief of Staff", { exact: true }).count(),
    1,
  );
  assert.equal(await agents.getByText("Agent unavailable").count(), 0);
  assert(
    await row.evaluate((el) => {
      const line = el.closest("[role=region]");
      return line.querySelector(".row") === el;
    }),
  );
  // The closed line does not count it while it waits.
  const closed = dialog.locator("[data-line=agents] > summary");
  assert.doesNotMatch(await closed.innerText(), /Chief of Staff/);
  const more = await openMore();
  assert.equal(await more.getByText("Chief of Staff").count(), 0);
  await press(talk.getByRole("button", { name: talkTo }));
  await said("Orca shows the folder of this task. Look for “#89 · Chief");
  assert(await focused(talk.getByRole("button", { name: talkTo })));
  await views("conversation");
  await dialog.getByText(/ · 1 request in the conversation$/).waitFor();
  const decisions = await openLine("Decisions");
  const deeds = decisions
    .getByRole("list", { name: "What you asked for in the conversation" })
    .getByRole("listitem");
  assert.equal(await deeds.count(), 1);
  assert.match(
    await deeds.innerText(),
    /^Asked for a new final check 32m ago\s+The owner accepts .*\nLook at a plant/,
  );
  await deeds.scrollIntoViewIfNeeded();
  await viewsOf(demo)("decisions");
  // The history of the workflow does not say that the owner typed it on this page.
  const checks = decisions.locator(".final-checks details");
  assert.equal(await checks.count(), 2);
  await checks.nth(1).locator("summary").click();
  await checks
    .getByText("You asked for a new final check in the conversation: “The")
    .waitFor();
  // The row opens the panel of its agent, as for the other agents.
  const openedPanel = dialog.getByText(/is about\s+Sort the plants by room\./);
  await press(row);
  await openedPanel.waitFor();
  // Its end returns to the open line.
  await button("Close").click();
  await row.waitFor();
  await close();

  // Its agent says which task it is about, and gets no work.
  await tabs.getByText("Team").click();
  const listed = map.locator(".session").filter({ hasText: "About " + talked });
  await listed.getByText("Task chat").waitFor();
  await listed.getByRole("button").first().click();
  await openedPanel.waitFor();
  for (const name of ["New agent", "Reuse agent", "Mark as finished"])
    assert.equal(await button(name).count(), 0, name);
  assert.equal(await dialog.getByText("not about a task").count(), 0);
  await viewsOf(demo)("agent");
  // Its link opens the line where the conversation is.
  await press(dialog.getByRole("button", { name: talked }));
  await talk.waitFor();
  assert.match(page.url(), /\/agents$/);
  await close();

  // On a phone, with the keyboard, the owner starts the one of another task.
  await tabs.getByText("Tasks").click();
  await open(quiet);
  await openLine("Agents");
  await says("No conversation yet");
  assert.equal(await talk.getByRole("button").count(), 1);
  await says("This starts a conversation about this task.");
  await views("offer");
  await narrow();
  await press(talk.getByRole("button", { name: talkTo }));
  await said("The conversation starts");
  await says("Works for Ducky");
  await says(/ · Reads the task$/);
  await closed.getByText("Chief of Staff: works for Ducky").waitFor();
  assert(await focused(talk));
  assert.equal(await offers.count(), 0);
  // Its agent read the task.
  await wide();
  await visit("plants", "talk-waits");
  await open(quiet);
  await openLine("Agents");
  await useTheme(page, "light");
  await narrow();
  await says("Waits for a message");
  await says(/ · Read the task$/);
  await says("Ducky cannot open this conversation from here.");
  assert(await fits(dialog));
  await talk.scrollIntoViewIfNeeded();
  await shot("started-phone");
  await press(row);
  await dialog
    .getByText(/is about\s+Let a neighbor water the plants\./)
    .waitFor();
  assert(await fits(dialog));
  await button("Close").click();
  await row.waitFor();
  await wide();
  await close();

  // Work that is over, or that nobody started, offers nothing.
  for (const title of [merged, fresh]) {
    await open(title);
    if (await closed.count()) await openLine("Agents");
    assert.equal(await talk.count(), 0, title);
    await close();
  }
  // A project without a Chief of Staff has none either.
  await visit("notes");
  await open("Sync notes between devices");
  await openLine("Agents");
  assert.equal(await talk.count(), 0);
  await close();
  // The panel of a task outside its project has it too.
  await demo.openTask(talked);
  await openLine("Agents");
  await says("Waits for a message");
});

// What the page sends, and what it says when something is wrong.
await prove(async (tools) => {
  const { page, base, map, dialog, button, narrow, wide, fits, shot } = tools;
  const { now: card, openLine } = tools;
  const { talk, row, offers, says, press, views } = talkTools(tools);
  const { projectId, scoped, synthetic } = await answerProject(page);
  const [builder] = synthetic.bots;
  const { sourceId } = builder;
  synthetic.bots.push(bot(sourceId, "Boss", { kind: "chief" }));
  const work = crypto.randomUUID();
  const at = new Date().toISOString();
  synthetic.assignments = scoped.assignments = [
    {
      ...{ requestId: work, projectId, taskId: "123", profile: "auto" },
      ...{ orchestrator: "paseo", provider: "codex", createdAt: at },
      ...{ status: "started", agentId: "sample1", botId: builder.id },
    },
  ];
  const others = scoped.agents;
  const agent = {
    ...{ ...others[0], id: "talk", title: "Example · Boss", taskLinks: [] },
    ...{ status: "idle", unread: false, chat: projectId, talk: work },
    url: "paseo://h/local/agent/talk",
  };
  // What the overview has. The page reads it again when it opens.
  const now = (state, { own, ...more } = {}) => {
    const tool = own?.orchestrator ?? "paseo";
    synthetic.talks = [
      {
        ...{ id: crypto.randomUUID(), work, projectId, taskId: "123" },
        ...{ orchestrator: tool, at, state, actions: [] },
        ...(own && { agentId: own.id }),
        ...more,
      },
    ];
    synthetic.agents = scoped.agents = own ? [...others, own] : others;
    synthetic.held = [
      {
        ...{ projectId, prs: [], tasks: [], others: { prs: [], tasks: [] } },
        agents: synthetic.agents.map((a) => a.id),
      },
    ];
  };
  const requests = [];
  // Each answers one request.
  const answers = [];
  await page.route("**/api/talks", (route) => {
    requests.push(talkStart.parse(route.request().postDataJSON()));
    const answer = answers.shift();
    return answer ? answer(route) : route.abort();
  });
  const visit = async (from = base) => {
    await page.goto("about:blank");
    await page.goto(`${from}/#projects/${projectId}/tasks/123`);
    await openLine("Agents");
    await talk.waitFor();
  };
  const alert = noteIn(talk);
  const start = talk.getByRole("button", { name: talkTo });

  // Without a tool for its agents, the row says why the button is off.
  const { services } = synthetic.projects[0];
  synthetic.projects[0].services = { ...services, agents: { tools: [] } };
  await visit();
  assert(await start.isDisabled());
  await talk.getByRole("button", { name: "Open Services" }).waitFor();
  synthetic.projects[0].services = services;

  // Ducky refuses, and says why. The keyboard stays there.
  await visit();
  answers.push((route) =>
    route.fulfill({
      status: 409,
      json: { error: "Choose a Codex account that is signed in." },
    }),
  );
  await press(start);
  await alert.getByText("Choose a Codex account that is signed in.").waitFor();
  assert(await focused(start));
  await views("refused");
  // Without an answer, a retry repeats the same request. So does a double click.
  await start.dblclick();
  await alert.getByText("Ducky gave no answer about Example task").waitFor();
  assert.equal(requests.length, 2);
  answers.push((route) => {
    now({ kind: "starting" }, { id: requests[0].id });
    return route.fulfill({ json: { ok: true } });
  });
  await press(start);
  await says("Starts");
  await says("Paseo does not list it yet.");
  assert(await focused(talk));
  // Nothing to open yet.
  assert.equal(await talk.getByRole("button").count(), 0);
  assert.equal(requests.length, 3);
  for (const request of requests)
    assert.deepEqual(request, { work, id: requests[0].id });

  // Another one takes the place of one that failed or that is gone.
  const again = talk.getByRole("button", {
    name: "Start another conversation",
  });
  now({ kind: "failed", reason: "Boss: choose an account." });
  await visit();
  await says("Did not start");
  await says("Boss: choose an account.");
  await views("failed");
  // One that waits for a place needs nobody.
  now({ kind: "waiting" });
  await visit();
  await says("Did not start yet");
  await says("Ducky starts it as soon as it can.");
  assert.equal(await talk.getByRole("button").count(), 0);
  await views("waiting");
  now({ kind: "gone" });
  const [{ id: replaces }] = synthetic.talks;
  await visit();
  await says("Is gone");
  await says("It is no longer in Paseo.");
  assert.equal(await talk.getByText("This starts a conversation").count(), 0);
  // Long words wrap.
  const long = "w".repeat(200);
  answers.push((route) => {
    const after = "The earlier conversation is no longer in Paseo.";
    const actions = [
      { at, do: "send", text: `Keep the name ${long}` },
      { at, do: "answer", answer: "merge", text: "You accepted it." },
      { at, do: "resume" },
    ];
    now({ kind: "open" }, { own: agent, after, actions });
    return route.fulfill({ json: { ok: true } });
  });
  await press(again);
  await says("no longer in Paseo. This one took its place.");
  const last = requests.at(-1);
  assert.deepEqual(last, { work, id: last.id, replaces });
  assert.notEqual(last.id, requests[0].id);
  assert.match(await row.innerText(), /^Boss\s+Chief of Staff · Paseo · Read/);
  // Also without a workflow, whose checks would be there too.
  const decisions = await openLine("Decisions");
  assert.deepEqual(await decisions.locator("li b").allInnerTexts(), [
    "Sent a message to the agent",
    "Changed the answer of the final check to Merge",
    "Resumed the workflow",
  ]);
  await decisions.scrollIntoViewIfNeeded();
  await viewsOf(tools)("history");

  // Paseo opens the exact conversation, also from a paired device.
  const link = talk.getByRole("link", { name: talkTo });
  assert.equal(await link.getAttribute("href"), agent.url);
  const device = await pairedDevice(page, base);
  await visit(device);
  assert.equal(await link.getAttribute("href"), agent.url);
  // Orca opens nothing there.
  now(
    { kind: "open" },
    {
      own: { ...agent, orchestrator: "orca", url: undefined, canOpen: true },
    },
  );
  await narrow();
  await visit(device);
  await says("Orca can open this conversation only on your Mac.");
  await says("look for “Example · Boss”");
  assert.equal(await link.count(), 0);
  assert(await fits(dialog));
  await talk.scrollIntoViewIfNeeded();
  await shot("device-phone");
  await wide();

  // What else it can be. Only a permission needs the owner.
  const board = async () => {
    await button("Close").click();
    await dialog.waitFor({ state: "detached" });
    await map.getByRole("button", { name: /^Board/ }).click();
    return map.locator(".board").getByText("Example · Boss");
  };
  now(
    { kind: "working", for: "you" },
    { own: { ...agent, status: "running" } },
  );
  await visit();
  await says("Talks with you");
  assert.equal(await (await board()).count(), 0);
  now({ kind: "open" }, { own: { ...agent, status: "done", unread: true } });
  await visit();
  assert.equal(await (await board()).count(), 0);
  now({ kind: "open" }, { own: { ...agent, status: "failed" } });
  await visit();
  await says("Last turn failed");
  await says("The next message can still work.");
  assert.equal(await talk.getByText("Read the task").count(), 0);
  await views("turn-failed");
  now(
    { kind: "working", for: "permission" },
    { own: { ...agent, status: "waiting" } },
  );
  await visit();
  await says("Waits for a permission");
  await says("Answer it in Paseo.");
  // It is also in the card, or in what else needs the owner.
  const permission = card.getByText("Waits for a permission", { exact: true });
  await permission.waitFor();
  const other = card.getByRole("button", { name: /Example · Boss/ });
  if (await other.count()) await press(other);
  await card.getByText("Example · Boss", { exact: true }).waitFor();
  const inPaseo = card.getByRole("link", { name: "Open in Paseo" });
  assert.equal(await inPaseo.getAttribute("href"), agent.url);
  await views("permission");
  await (await board()).waitFor();
  await map.getByText("Waits for a permission").waitFor();
  await map.getByText("About Example task").waitFor();
  // Ducky still has what the tool said before.
  now({ kind: "unchecked", reason: "Paseo did not answer." }, { own: agent });
  await visit();
  await says("Not known");
  await says("Ducky cannot check it now. Paseo did not answer.");
  assert.equal(await offers.count(), 0);
  // On the Mac, a double click opens Orca once.
  const inOrca = { orchestrator: "orca", url: undefined, canOpen: true };
  now({ kind: "open" }, { own: { ...agent, ...inOrca } });
  let opened = 0;
  await page.route("**/api/action", async (route) => {
    opened++;
    await page.waitForTimeout(300);
    await route.fulfill({ json: { ok: true } });
  });
  await visit();
  await start.dblclick();
  await page.locator(".toast").getByText("Orca shows the folder").waitFor();
  assert.equal(opened, 1);
  // Another agent began the task again, so it can have another conversation.
  now({ kind: "over" }, { own: agent, work: crypto.randomUUID() });
  await visit();
  await says("This starts a conversation about this task.");
  assert.equal(await talk.getByText("Task is over").count(), 0);
  // The owner can still read it once the task is over.
  scoped.tasks.find((t) => t.id === "123").completed = true;
  now({ kind: "over" }, { own: agent });
  await visit();
  await says("Task is over");
  await talk.getByRole("link", { name: "Read the conversation" }).waitFor();
  await views("over");
  now({ kind: "gone" });
  await visit();
  await says("Is gone");
  await says("It is no longer in Paseo.");
  assert.equal(await again.count(), 0);
});
