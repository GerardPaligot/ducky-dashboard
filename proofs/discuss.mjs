import assert from "node:assert/strict";
import { chatMessage, chatPrompt } from "../shared/chat.ts";
import { askProposal } from "../shared/discuss.ts";
import { chatRequest } from "../shared/schema/chats.ts";
import { bot } from "./lib/bots.mjs";
import { noteIn, tryAgain } from "./lib/clicks.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { partsOf } from "./lib/project.mjs";
import { answerProject } from "./lib/server.mjs";
import { viewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

// The owner brings a proposal to an Assistant, and comes back to the proposals. Everything
// is done with the keyboard.

const parts = (demo) => {
  const { page, button } = demo;
  const { area, enter, focused } = partsOf(demo);
  const named = (name) => page.getByRole("dialog", { name, exact: true });
  const form = named("Discuss a proposal");
  return {
    ...{ area, enter, focused, form, named },
    question: form.getByLabel("Your question (optional)"),
    send: button("Send to the Assistant"),
    start: button("Start conversation"),
    async prompt() {
      // The button waits for the text of what is written now.
      await form.locator("button.primary:enabled").waitFor();
      return form
        .locator("pre")
        .filter({ hasNotText: "Preparing the prompt…" })
        .textContent();
    },
    toast: (text) => page.locator(".toast").getByText(text).waitFor(),
    // From the first tab of the project.
    async openCard(title) {
      const card = named(title);
      await enter(
        area("Needs you").locator(".attention").filter({ hasText: title }),
      );
      await card.waitFor();
      return card;
    },
  };
};

// An "off" button takes the focus and says why, and does nothing.
const staysOff = async (page, target, form) => {
  assert.equal(await target.getAttribute("aria-disabled"), "true");
  await target.focus();
  await page.keyboard.press("Enter");
  assert.equal(await form.count(), 0);
};
const discuss = (card, name) =>
  card.getByRole("button", { name: "Discuss " + name, exact: true });

await proveDemo(async (demo) => {
  const { page, base } = demo;
  const { enter, focused, form, named, openCard } = parts(demo);
  const { prompt, question, start, toast } = parts(demo);
  const views = viewsOf(demo);
  // The button has the focus again, and is on screen.
  const comesBack = async (card, name) => {
    await card.waitFor();
    const button = discuss(card, name);
    await focused(button);
    const { y, height } = await button.boundingBox();
    assert(y >= 0 && y + height <= page.viewportSize().height, name);
  };
  const visit = async (place) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/plants" + place);
  };

  // A cleanup. This project has no conversation yet, so the message starts one.
  await visit("");
  const cleanups = await openCard("Cleanups");
  const words = cleanups.getByLabel("What to do in cleanup 1");
  await words.fill("My own words");
  await enter(discuss(cleanups, "cleanup 1"));
  await focused(question);
  assert.match(await prompt(), /Title:\n {3}> One place that writes an amount/);
  // It is the text that Ducky has.
  assert.doesNotMatch(await prompt(), /My own words/);
  await page.keyboard.type("Is it worth it?");
  assert.match(await prompt(), /The question of the owner:\nIs it worth it\?$/);
  await views("start");
  // It names the proposal, also while the prompt is closed.
  await form
    .locator("p")
    .getByText(/^One place that writes an amount/)
    .waitFor();
  // Escape goes back to the button of this proposal, where the words of the owner still are.
  await page.keyboard.press("Escape");
  await form.waitFor({ state: "detached" });
  await comesBack(cleanups, "cleanup 1");
  assert.equal(await words.inputValue(), "My own words");
  // The question was only for that form.
  await enter(discuss(cleanups, "cleanup 1"));
  assert.equal(await question.inputValue(), "");
  await enter(start);
  await toast("Conversation started");
  await cleanups.waitFor();
  assert.equal(await words.inputValue(), "My own words");
  // The proposal still waits, and the Assistant works on the first message.
  await cleanups.getByRole("button", { name: "Accept cleanup 2" }).waitFor();
  const next = discuss(cleanups, "cleanup 2");
  await cleanups.getByText("This teammate works now.").first().waitFor();
  await staysOff(page, next, form);
  await viewsOf({ ...demo, dialog: cleanups })("busy");

  // A rule, then a principle and a goal. A line that stays as it is has nothing to discuss.
  await visit("");
  const rules = await openCard("Rules from the reviews");
  await enter(discuss(rules, "rule 2"));
  assert.match(await prompt(), /Kind of proposal:\n {3}> \w+ a rule/);
  await enter(form.getByRole("button", { name: "Cancel" }));
  await comesBack(rules, "rule 2");

  await visit("/workflow");
  const line = workflowIn(page).line("Principles and goals");
  await line.open();
  await enter(line.area.getByRole("button", { name: /^Open the princ/ }));
  const compass = named("Principles and goals");
  await enter(compass.getByRole("button", { name: /^Propose/ }).first());
  const list = compass.getByRole("region", { name: "Proposals" });
  await later(compass.getByText(/^\d+ to decide$/));
  const lines = await list.locator("li[aria-labelledby]").evaluateAll((all) =>
    all.map((li) => ({
      name: li.querySelector("h4").innerText,
      stays: li.innerText.includes("Stays as it is"),
      discusses: !!li.querySelector("[aria-label^='Discuss ']"),
    })),
  );
  assert(lines.some((l) => l.stays) && lines.some((l) => !l.stays));
  for (const { discusses, stays } of lines) assert.equal(discusses, !stays);
  const { name } = lines.find((l) => !l.stays);
  await enter(discuss(compass, name));
  assert((await prompt()).includes(`Name:\n   > ${name}\n`));
  await page.keyboard.press("Escape");
  await comesBack(compass, name);
  // Once it is sent, the button is off. The reason is below the row, and the arrows stay.
  await enter(discuss(compass, name));
  await enter(start);
  await comesBack(compass, name);
  const row = list.getByRole("listitem", { name, exact: true });
  const reason = row.getByText("This teammate works now.");
  await reason.waitFor();
  const [off, down, below] = await Promise.all(
    [
      discuss(compass, name),
      row.getByRole("button", { name: `Move ${name} down` }),
      reason,
    ].map((part) => part.boundingBox()),
  );
  assert(Math.abs(off.y - down.y) < 8, "The arrows left the row.");
  assert(below.y >= off.y + off.height, "The reason is in the row.");
  await viewsOf({ ...demo, dialog: compass })("line");
});

const at = "2026-01-31T10:00:00.000Z";

await prove(async (tools) => {
  const { page, base, map } = tools;
  const { enter, form, openCard, prompt, question } = parts(tools);
  const { send, start, toast } = parts(tools);
  const views = viewsOf(tools);
  const { synthetic, scoped, projectId } = await answerProject(page);
  const [project] = synthetic.projects;
  const rule = {
    ...{ id: crypto.randomUUID(), type: "remove", text: "Use tabs." },
    ...{ file: "AGENTS.md", reason: "The formatter does it." },
  };
  synthetic.lessons = {
    weekly: [],
    list: [
      {
        ...{ id: crypto.randomUUID(), projectId, createdAt: at },
        ...{ pulls: [{ number: 7, mergedAt: at }], rules: [rule] },
        state: { kind: "proposed", at },
      },
    ],
  };
  const about = { kind: "rule", value: rule };
  const guide = bot("p1", "Guide", {
    kind: "assistant",
    instructions: "Only answer questions.",
  });
  const agent = {
    ...synthetic.agents[0],
    ...{ id: "talk", title: "Guide", status: "idle", chat: projectId },
    ...{ url: undefined, canOpen: true, taskLinks: undefined },
    workspace: { id: "p1", name: "Main checkout" },
  };
  const now = (state, agents = []) => {
    synthetic.chats = state
      ? [
          {
            ...{ id: crypto.randomUUID(), projectId, orchestrator: "paseo" },
            ...{ botId: guide.id, agentId: "talk", state },
          },
        ]
      : [];
    synthetic.agents = scoped.agents = agents;
    return synthetic.chats[0]?.id;
  };
  const requests = [];
  const answers = [];
  await page.route("**/api/page/chat", (route) => {
    requests.push(chatRequest.parse(route.request().postDataJSON()));
    const answer = answers.shift();
    return answer ? route.fulfill(answer) : route.abort();
  });
  const opened = [];
  await page.route("**/api/page/act", (route) => {
    opened.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });
  const sent = {
    json: { assignment: { status: "started", orchestrator: "paseo" } },
  };
  const visit = async () => {
    await page.goto("about:blank");
    await page.goto(base + "/#projects/" + projectId);
    return openCard("Rules from the reviews");
  };

  // Without an Assistant, and with one that cannot get a message, the button says why.
  const isOff = async (says) => {
    const card = await visit();
    await card.getByText(says).waitFor();
    const button = discuss(card, "rule 1");
    await staysOff(page, button, form);
    return card;
  };
  now();
  const none = await isOff(
    "This project has no Assistant. Add one in the Team tab.",
  );
  await viewsOf({ ...tools, dialog: none })("no-assistant");
  synthetic.bots.push(guide);
  for (const [state, agents, says] of [
    [{ kind: "open" }, [{ ...agent, status: "running" }], "works now"],
    [{ kind: "open" }, [{ ...agent, status: "waiting" }], "waits for you in"],
    [{ kind: "open" }, [{ ...agent, hears: false }], "cannot send a message"],
    [{ kind: "unconfirmed" }, [], "does not know if this conversation"],
    [{ kind: "unchecked", reason: "Paseo is silent." }, [], "Paseo is silent."],
  ]) {
    now(state, agents);
    await isOff(says);
  }
  // With a second one that can get it, the owner can still discuss.
  const other = bot("p1", "Mentor", {
    kind: "assistant",
    instructions: "Only answer questions.",
  });
  synthetic.bots.push(other);
  const free = await visit();
  await enter(discuss(free, "rule 1"));
  await form.getByRole("radio", { name: "Mentor" }).waitFor();
  synthetic.bots.pop();

  // An open conversation gets it, and then Ducky opens it. A lost answer sends it once more
  // with the same ID.
  const chat = now({ kind: "open" }, [agent]);
  const card = await visit();
  await enter(discuss(card, "rule 1"));
  await question.fill("Why now?");
  await views("open");
  const instructions = askProposal(about, "Why now?");
  const message = chatMessage(project, { bot: guide, instructions }, false);
  assert.equal(await prompt(), message);
  await enter(send);
  await card.waitFor();
  // The dialog covers the page, so it says it too.
  const note = noteIn(card);
  await note.getByText("Ducky gave no answer about Guide").waitFor();
  assert.deepEqual(opened, []);
  await tryAgain(note);
  await form.getByText("This does not send it twice.").waitFor();
  assert.equal(await question.inputValue(), "Why now?");
  answers.push(sent);
  await enter(form.getByRole("button", { name: "Try again" }));
  await card.waitFor();
  await toast("Look for “Guide”.");
  assert.deepEqual(opened, [{ type: "open", id: "talk" }]);
  assert.deepEqual(requests[0], requests[1]);
  const { id: _, ...asked } = requests[0];
  assert.deepEqual(asked, {
    ...{ type: "ask", projectId, chat, instructions },
    prompt: message,
  });

  // What Ducky cannot open, it names.
  now({ kind: "open" }, [{ ...agent, canOpen: false }]);
  const closed = await visit();
  await enter(discuss(closed, "rule 1"));
  answers.push(sent);
  await enter(send);
  await toast(
    "Sent. Ducky cannot open this conversation from here. In Paseo, look for “Guide”.",
  );

  // One that is gone leaves its place to a new one, which Ducky does not open.
  const gone = now({ kind: "gone" });
  const last = await visit();
  await enter(discuss(last, "rule 1"));
  answers.push(sent);
  await enter(start);
  await toast("Conversation started");
  await last.waitFor();
  const begun = requests.at(-1);
  assert.deepEqual([begun.type, begun.replaces], ["start", gone]);
  assert.equal(begun.instructions, askProposal(about, ""));
  assert.equal(begun.prompt, chatPrompt(project, begun, false));
  assert.equal(opened.length, 1);
  assert.equal(await noteIn(map).count(), 0);
});
