import assert from "node:assert/strict";
import { withServices } from "../shared/services.ts";
import { withLessons } from "../shared/team-lessons.ts";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { noteIn } from "./lib/clicks.mjs";
import { later } from "./lib/page.mjs";
import { answerOverview } from "./lib/server.mjs";
import { isFocused, press, teamOf, touchable } from "./lib/team.mjs";
import { contrast, viewsOf } from "./lib/views.mjs";

const title = "A lesson for My team";
const known = "Before you finish a change, try it once with an empty field.";
const accepted = "Say in your answer what you did not check.";

const parts = (demo) => {
  const { page, map, dialog } = demo;
  const team = teamOf(demo);
  const { answer, bot, openTeam } = team;
  const inDialog = (role, name) =>
    dialog.getByRole(role, { name, exact: true });
  const section = map.getByRole("region", { name: "Lessons", exact: true });
  return {
    ...{ ...team, inDialog, section },
    need: page.locator(".need").filter({ hasText: title }),
    waiting: section
      .getByRole("button")
      .filter({ hasText: "Lesson to decide" }),
    line: (text) => section.getByRole("listitem").filter({ hasText: text }),
    text: inDialog("textbox", "Lesson"),
    discuss: inDialog("button", "Discuss this lesson"),
    prompt: () => dialog.locator("pre").textContent(),
    removal: (text) => inDialog("button", "Remove the lesson: " + text),
    // Each project that follows gets it.
    confirm: (projects) => press(answer(`Update ${projects}`)),
    async edit(name) {
      await openTeam();
      await press(bot(name));
      await press(inDialog("button", "Change"));
      await inDialog("button", "Save bot").waitFor();
    },
  };
};

const readable = async (area) => {
  for (const target of await area
    .locator(
      "p, h2, h3, legend, li, small, label, button:enabled:not([aria-disabled=true])",
    )
    .all())
    if (await target.isVisible())
      assert((await contrast(target)) >= 4.5, await target.innerText());
};

// From Needs you to the bots of the team, with the keyboard only.
const accepting = proveDemo(async (demo) => {
  const { page, dialog } = demo;
  const { confirm, inDialog, line, need, openTeam, removal } = parts(demo);
  const { section, text, toast, waiting } = parts(demo);
  assert.equal(await need.count(), 1);
  // The panel is after the page.
  await press(need, { go: "Shift+Tab" });
  await inDialog("heading", title).waitFor();
  const from = inDialog("list", "Where it comes from").getByRole("listitem");
  assert.equal(await from.count(), 2);
  await from
    .filter({ hasText: "poems" })
    .getByText(/without a title/)
    .waitFor();
  await inDialog("list", "Projects that would get it")
    .getByRole("listitem")
    .filter({ hasText: "songs" })
    .getByText("Public", { exact: true })
    .waitFor();
  await dialog.getByText("No test proves that this lesson helps").waitFor();
  assert.equal(await text.inputValue(), known);
  await viewsOf(demo)("panel");
  await readable(dialog);

  // Nothing that names a project goes to the others.
  await press(text, { use: "Control+a" });
  await page.keyboard.type("Look at Poems first.");
  await press(inDialog("button", "Accept"));
  await dialog
    .getByRole("alert")
    .getByText(/the name of a project or an owner/)
    .waitFor();
  await press(text, { go: "Shift+Tab", use: "Control+a" });
  const words = "Try a change once with an empty field.";
  await page.keyboard.type(words);
  await press(inDialog("button", "Accept"));

  // The form of the first bot that writes code, with the new line.
  await inDialog("heading", "Change Builder").waitFor();
  await removal(words).waitFor();
  await removal(accepted).waitFor();
  const instructions = inDialog(
    "textbox",
    "Instructions of this bot (optional)",
  );
  assert.equal(await instructions.inputValue(), "Keep each change small.");
  await press(inDialog("checkbox", "Sage"), { use: "Space" });
  await dialog.getByText("Also add it to").scrollIntoViewIfNeeded();
  await viewsOf(demo)("form");
  await readable(dialog.locator(".bot-lessons"));
  await press(inDialog("button", "Save bot"));
  await confirm("2 projects");
  await later(toast.getByText("Bot saved"));

  await openTeam();
  await line(words).getByText("Builder and Sage").waitFor();
  await line(accepted).getByText("Builder", { exact: true }).waitFor();
  assert.equal(await waiting.count(), 0);
  assert.equal(await need.count(), 0);
  await section.scrollIntoViewIfNeeded();
  await demo.shot("accepted");
});

// The owner asks the Assistant of the first project behind it, and decides afterwards.
const discussing = proveDemo(async (demo) => {
  const { page, dialog, narrow, fits } = demo;
  const { closed, discuss, inDialog, need, prompt } = parts(demo);
  const { text, toast } = parts(demo);
  const comesBack = async () => {
    await inDialog("heading", title).waitFor();
    await discuss.waitFor();
    await later(page.locator(":focus").and(discuss));
    assert(await isFocused(discuss));
  };
  await press(need, { go: "Shift+Tab" });
  await press(text, { use: "Control+a" });
  await page.keyboard.type("My own words");
  await press(discuss);
  await inDialog("heading", "Discuss a proposal").waitFor();
  await dialog.getByText("Your question (optional)").waitFor();
  const asked = await prompt();
  // The words that Ducky saved, and nothing of the rules of the projects.
  assert(asked.includes(`\nLesson:\n   > ${known}`), asked);
  assert.match(asked, /poems/);
  assert.doesNotMatch(asked, /My own words|without a title|songs/i);
  await viewsOf(demo)("discuss");
  // Escape goes back to the button, and the words of the owner are still there.
  await page.keyboard.press("Escape");
  await comesBack();
  assert.equal(await text.inputValue(), "My own words");

  await press(discuss);
  await press(inDialog("button", "Start conversation"));
  await later(toast.getByText("Conversation started"));
  await comesBack();
  assert.equal(await text.inputValue(), "My own words");
  // It decided nothing. The Assistant works, so the button is off and says why.
  await dialog.getByText("This teammate works now.").waitFor();
  assert.equal(await discuss.getAttribute("aria-disabled"), "true");
  assert(await inDialog("button", "Accept").isEnabled());
  await readable(dialog);
  await viewsOf(demo)("discussed");
  // Closing the panel forgets the words, as before.
  await page.keyboard.press("Escape");
  await closed();
  await need.click();
  await text.waitFor();
  assert.equal(await text.inputValue(), known);
  await narrow();
  await touchable(dialog.locator(".team-lesson button"));
  assert(await fits(dialog));
});

// On a phone: from the page of the team, one is refused and one goes away.
const refusing = proveDemo(async (demo) => {
  const { dialog, narrow, fits, shot } = demo;
  const { confirm, edit, inDialog, line, openTeam, removal } = parts(demo);
  const { section, toast, waiting } = parts(demo);
  await openTeam();
  await narrow();
  await waiting.waitFor();
  await section.scrollIntoViewIfNeeded();
  assert(await fits(demo.map));
  await shot("team-phone");
  await touchable(section.getByRole("button"));
  await press(waiting);
  await inDialog("heading", title).waitFor();
  await touchable(dialog.locator(".team-lesson button"));
  await press(inDialog("button", "Refuse"));
  await later(toast.getByText("Lesson refused"));
  await waiting.waitFor({ state: "detached" });

  await edit("Builder");
  await touchable(dialog.locator(".bot-lessons button"));
  await press(removal(accepted));
  await removal(accepted).waitFor({ state: "detached" });
  await press(inDialog("button", "Save bot"));
  await confirm("1 project");
  await later(toast.getByText("Bot saved"));
  await openTeam();
  await line(accepted).waitFor({ state: "detached" });
  assert.equal(await section.count(), 0);
});

// A bot with ten lessons says which one goes, before anything is saved.
const replacing = proveDemo(async (demo) => {
  const { dialog, page } = demo;
  const { confirm, edit, inDialog, line, need, openTeam, removal } =
    parts(demo);
  const { toast } = parts(demo);
  const ten = Array.from(
    { length: 10 },
    (_, i) => `Check part ${i + 1} twice.`,
  );
  const instructions = inDialog(
    "textbox",
    "Instructions of this bot (optional)",
  );
  const save = inDialog("button", "Save bot");
  await edit("Sage");
  await instructions.fill(withLessons("Write short sentences.", ten));
  await removal(ten[9]).waitFor();
  await save.click();
  await confirm("2 projects");
  await later(toast.getByText("Bot saved"));

  await need.click();
  await inDialog("button", "Accept").click();
  await inDialog("checkbox", "Sage").check();
  const which = dialog.getByLabel(/^Sage has 10 lessons.*does it replace/);
  await which.waitFor();
  assert(await save.isDisabled());
  await which.selectOption(ten[3]);
  await demo.shot("replace");
  await save.click();
  await confirm("2 projects");
  await later(toast.getByText("Bot saved"));
  await openTeam();
  await line(known).getByText("Builder and Sage").waitFor();
  await page.evaluate(() => (location.hash = "teams"));
  await edit("Sage");
  await removal(known).waitFor();
  assert.equal(await removal(ten[3]).count(), 0);
  assert.equal(await dialog.locator(".bot-lessons li").count(), 10);
});

// A new team starts with the bots of another one, without its lessons.
const copying = proveDemo(async (demo) => {
  const { button, dialog, map } = demo;
  const { closed, section, toast } = parts(demo);
  await button("Teams").click();
  await button("New team").click();
  await dialog.getByLabel("Name of the team").fill("Tools");
  await dialog.getByLabel("A copy of a team").check();
  await dialog.getByLabel("Team to copy").selectOption({ label: "My team" });
  await button("Create team").click();
  await closed();
  await later(toast.getByText("Tools created"));
  await map.getByRole("heading", { level: 1, name: "Tools" }).waitFor();
  assert.equal(await section.count(), 0);
});

// Outside the demo, which reads everything again after each change.
const reopening = prove(async (tools) => {
  const { base, dialog, map, page } = tools;
  const { discuss, inDialog, need, text, waiting } = parts(tools);
  const team = "my-team";
  const id = crypto.randomUUID();
  const at = new Date().toISOString();
  const shown = {
    ...{ id, team, at, text: known, owner: "github:example" },
    ...{ personal: true, state: "proposed", from: [] },
    ...{ marks: [], why: ["This one is about the lesson."] },
  };
  const overview = await answerOverview(page);
  const project = withServices({
    ...{ id: crypto.randomUUID(), name: "Example", sourceId: "p1" },
    ...{ workspaceId: "demo", workspaceName: "Example" },
    ...{ repository: "example/android", tasks: { tracker: "github" } },
  });
  overview.projects = [project];
  // A job of the owner. One that is a skill has no text, so it gets no lesson.
  const job = { on: "task", writes: false, asks: true, perDay: 5 };
  const owned = (name, more, instructions) =>
    bot(team, name, {
      kind: "own-job",
      job: { ...job, ...more },
      instructions,
    });
  const bots = [
    owned("Sorter", { skill: "sort-tasks" }, ""),
    owned("Scribe", {}, "Write what is missing."),
    bot(team, "Builder"),
  ];
  Object.assign(overview, {
    ...{ teams: [{ id: team, name: "My team" }], bots },
    lessons: {
      ...{ list: [], weekly: [] },
      team: [{ id, team, at, name: "My team", projectIds: [project.id] }],
    },
  });
  const other = "This one is about other projects.";
  let reads = 0;
  await page.route("**/api/lessons/team*", async (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      shown.text = request.postDataJSON().text;
      return route.fulfill({ json: {} });
    }
    reads++;
    const json = { lessons: [{ ...shown }], projects: [], why: [other] };
    // Longer than the panel needs to open.
    if (reads > 1) await new Promise((done) => setTimeout(done, 500));
    return route.fulfill({ json });
  });
  await page.goto(base + "/");
  await need.click();
  await text.waitFor();
  await dialog.getByText("This one is about the lesson.").waitFor();
  assert.equal(await dialog.getByText(other).count(), 0);
  await dialog.getByText("This project has no Assistant.").waitFor();
  assert.equal(await discuss.getAttribute("aria-disabled"), "true");
  // Without words, the panel says what is missing.
  await text.fill(" ");
  await dialog.getByText("Write the lesson first.").waitFor();
  assert(await inDialog("button", "Accept").isDisabled());
  await readable(dialog);
  // The owner comes back to this window, and Ducky asks GitHub nothing.
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
  );
  const words = "Try a change once with an empty field.";
  // Once it is accepted, the panel shows what Ducky saved, without the last space.
  await text.fill(words + " ");
  assert.equal(reads, 1);
  await inDialog("button", "Accept").click();
  await inDialog("heading", "Change Builder").waitFor();
  await inDialog("checkbox", "Scribe").waitFor();
  assert.equal(await inDialog("checkbox", "Sorter").count(), 0);
  await inDialog("button", "Cancel").click();
  await need.click();
  await text.waitFor();
  assert.equal(await text.inputValue(), words);
  await page.goto(base + "/#teams/" + team);
  await page.reload();
  const reason = map.getByText(other);
  await reason.waitFor();
  assert((await contrast(reason)) >= 4.5);

  // The job keeps its text and its lessons apart. With a skill, it has neither.
  const kept = withLessons("Write what is missing.", [words]);
  bots[1].instructions = kept;
  await page.reload();
  const { bot: cardOf } = parts(tools);
  await cardOf("Scribe").click();
  await inDialog("button", "Change").click();
  const does = dialog.getByLabel("What it does");
  assert.equal(await does.inputValue(), "Write what is missing.");
  await inDialog("button", "Remove the lesson: " + words).waitFor();
  await does.fill(" ");
  await dialog.getByText("Write what it does, or choose a skill.").waitFor();
  assert(await inDialog("button", "Save bot").isDisabled());

  // A message that nobody confirmed is also in the panel, which covers the page.
  bots.push(bot("p1", "Guide", { kind: "assistant" }));
  await page.route("**/api/chats", (route) => route.abort());
  await page.goto("about:blank");
  await page.goto(base + "/");
  await need.click();
  await discuss.click();
  await inDialog("button", "Start conversation").click();
  await inDialog("heading", title).waitFor();
  await noteIn(dialog).getByText("Ducky gave no answer about Guide").waitFor();
  // Without a project behind it that follows the team, there is nobody to ask.
  overview.lessons.team[0].projectIds = [];
  await page.goto("about:blank");
  await page.goto(base + "/#teams/" + team);
  await waiting.click();
  await inDialog("button", "Refuse").waitFor();
  assert.equal(await discuss.count(), 0);
});

await Promise.all([
  ...[accepting, discussing, refusing, replacing, copying, reopening],
]);
