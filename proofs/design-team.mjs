import assert from "node:assert/strict";
import { defaultFormat } from "../shared/designs.ts";
import { proveDemo } from "./lib/demo.mjs";
import { viewsOf } from "./lib/views.mjs";
import { designTools } from "./lib/designs.mjs";
import { seePrompts } from "./lib/bots.mjs";

// Who writes the design, and in which format.
await proveDemo(async (demo) => {
  const { page, dialog, button, pickBot, mate, map, nav, tabs, adjust } = demo;
  const { readPrompt, field, visit } = demo;
  const { direction, focused, form, known, line, people } = designTools(demo);
  const { toggle } = designTools(demo);
  const views = viewsOf(demo);

  // A project without a designer creates one, and the form keeps the rest.
  const task = "Update tracker blocking rules";
  await visit("projects/browser");
  await tabs.getByText("Team").click();
  await map.getByRole("button", { name: /^Architect/ }).click();
  await button("Delete").click();
  await button("Delete bot").click();
  await dialog.waitFor({ state: "hidden" });
  await form(task);
  await pickBot("Implementer");
  await known.fill("Keep the old rules.");
  await toggle.check();
  await dialog
    .getByText("This needs an Architect, and this project has none.")
    .waitFor();
  await dialog.getByText("Create a bot for the design first.").waitFor();
  assert(await button("Start the designer").isDisabled());
  await direction.fill("Read the rules from one file.");
  await views("no-designer");
  await button("Create a bot").click();
  const format = field("Format of the design").or(
    dialog.getByRole("textbox", { name: "Format of the design" }),
  );
  assert.equal(await format.inputValue(), defaultFormat);
  assert.deepEqual(await field("Kind").locator("option").allInnerTexts(), [
    "Architect",
  ]);
  // Cancel returns to the button, and nothing is lost.
  await button("Cancel").click();
  assert(await focused(button("Create a bot")));
  await button("Create a bot").click();
  // It fits alone, but not with a long direction.
  await format.fill("Write one page.\n" + "Say it once more. ".repeat(400));
  await button("Create bot").click();
  await line.waitFor();
  assert(await focused(toggle));
  assert(await mate("Implementer").isChecked());
  assert.equal((await people())[0], "Formalizer writes the design");
  assert.equal(await direction.inputValue(), "Read the rules from one file.");
  assert.match(await readPrompt("Design"), /Write one page\./);
  // This project has no workflow, and the design does not need one.
  await seePrompts(dialog);
  assert.deepEqual(await dialog.getByRole("tab").allInnerTexts(), [
    "Design",
    "Build",
  ]);
  await dialog
    .getByText(
      "marked in the prompts: the name of the file of the design, the command of Ducky and the key of this task.",
    )
    .waitFor();
  await button("Back").click();
  const text = await direction.inputValue();
  await direction.fill("Read one file. ".repeat(270));
  await dialog.getByText(/The prompt “Design” is \d+ characters/).waitFor();
  await dialog
    .getByText("Shorten the direction, the format of the design or the")
    .waitFor();
  assert(await button("Start Formalizer").isDisabled());
  await views("too-long");
  await direction.fill(text);
  await button("Start Formalizer").click({ trial: true });

  // Both work in one worktree, so another tool for one of them starts nothing.
  await adjust();
  const setup = dialog.getByRole("group", { name: "Formalizer writes the" });
  await setup.getByLabel("Orchestrator").selectOption("orca");
  await dialog
    .getByText("Formalizer uses Orca and Implementer uses Paseo.")
    .waitFor();
  await dialog.getByText("They need the same tool.").waitFor();
  assert(await button("Start Formalizer").isDisabled());
  await views("two-tools");
  await setup.getByLabel("Orchestrator").selectOption("paseo");
  await button("Start Formalizer").click({ trial: true });
  await toggle.uncheck();
  assert.equal(await known.inputValue(), "Keep the old rules.");
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  console.log("a missing designer is created without losing the form");

  // Its form says when the format is too long, and brings the default one back.
  await tabs.getByText("Team").click();
  await map.getByRole("button", { name: /^Formalizer/ }).click();
  await dialog.getByText("Write one page.").waitFor();
  await button("Change").click();
  assert.match(await format.inputValue(), /^Write one page\./);
  await format.fill("Say it once more. ".repeat(500));
  await dialog.getByText(/The format is \d+ characters too long/).waitFor();
  assert(await button("Save bot").isDisabled());
  await views("format-too-long");
  await format.fill(" ");
  await dialog.getByText("Write a format, or use the default one.").waitFor();
  assert(await button("Save bot").isDisabled());
  await button("Use the default format").click();
  assert.equal(await format.inputValue(), defaultFormat);
  assert.equal(await button("Use the default format").count(), 0);
  await views("format");
  await button("Save bot").click();
  await map.getByRole("button", { name: /^Formalizer/ }).click();
  await dialog.getByText("The default format.").waitFor();
  await page.keyboard.press("Escape");
  // Another kind has no format.
  await button("New bot").click();
  assert.equal(await format.count(), 0);
  await field("Kind").selectOption({ label: "Architect" });
  await format.waitFor();
  await dialog.getByRole("textbox", { name: "Name" }).fill("Second designer");
  await field("Orchestrator").selectOption("orca");
  await button("Create bot").click();
  await map.getByRole("button", { name: /^Second designer/ }).waitFor();
  // The owner chooses between several.
  await form(task);
  await pickBot("Implementer");
  await toggle.check();
  await dialog.getByText("Choose who writes the design.").waitFor();
  assert.equal(await line.count(), 0);
  await mate("Second designer").check();
  assert.equal((await people())[0], "Second designer writes the design");
  // Its tool is another one, so Details opens by itself.
  await dialog
    .getByText("Second designer uses Orca and Implementer uses Paseo.")
    .waitFor();
  await dialog
    .getByRole("group", { name: "Second designer writes the design" })
    .getByLabel("Orchestrator")
    .selectOption("paseo");
  await button("Start Second designer").click({ trial: true });
  await views("several");
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  await nav.getByRole("button", { name: "Overview", exact: true }).waitFor();
  console.log("each designer has its own format, and the default one returns");
});
