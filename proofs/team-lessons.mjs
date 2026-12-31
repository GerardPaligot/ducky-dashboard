import assert from "node:assert/strict";
import { withLessons } from "../shared/team-lessons.ts";
import { proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { press, teamOf, touchable } from "./lib/team.mjs";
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
    .locator("p, h2, h3, legend, li, small, label, button:enabled")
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

await Promise.all([accepting, refusing, replacing, copying]);
