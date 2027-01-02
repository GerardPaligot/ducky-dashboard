import assert from "node:assert/strict";
import { defaultFormat } from "../shared/designs.ts";
import { proveDemo } from "./lib/demo.mjs";
import { viewsOf } from "./lib/views.mjs";
import { designTools } from "./lib/designs.mjs";
import { seePrompts } from "./lib/bots.mjs";

// The form of a start with a design, until its designer works.
await proveDemo(async (demo) => {
  const { page, dialog, button, pickBot, mate, adjust, readPrompt } = demo;
  const { another, field, openLine } = demo;
  const { direction, focused, known, line, marks } = designTools(demo);
  const { panel, people, scale, sessions, toggle } = designTools(demo);
  const views = viewsOf(demo);

  // The workflow has an Architect, so it is on, and the owner can turn it off for one task.
  // The designer is not one of those who take the task.
  await scale();
  assert.equal(await mate("Sage").count(), 0);
  assert.equal(await toggle.count(), 0);
  await pickBot("Cook");
  assert(await toggle.isChecked());
  await toggle.uncheck();
  await views("off");
  // The two texts never mix.
  await known.fill("Use whole numbers.");
  await toggle.check();
  assert.deepEqual(await people(), [
    "Sage writes the design",
    "Chief of Staff reads and approves it",
    "Cook builds from it",
  ]);
  assert.equal(await known.count(), 0);
  await dialog.getByText("Which direction should Sage take?").waitFor();
  assert.equal(await direction.inputValue(), "");
  assert.equal(
    await direction.getAttribute("placeholder"),
    "The approach you expect, or one to avoid…",
  );
  await direction.fill("Round to what a kitchen can measure.");
  await views("on");
  await toggle.uncheck();
  assert.equal(await known.inputValue(), "Use whole numbers.");
  await button("Start Cook").waitFor();
  await toggle.check();
  assert.equal(
    await direction.inputValue(),
    "Round to what a kitchen can measure.",
  );

  // Details has the setup of both, and both can wait for later.
  await adjust();
  await dialog.getByLabel("Start later").waitFor();
  for (const name of ["Sage writes the design", "Cook builds from it"])
    await dialog
      .getByRole("group", { name })
      .getByRole("combobox", { name: "Model" })
      .waitFor();
  await views("details");

  // Each prompt is there, and what Ducky fills in is marked.
  await seePrompts(dialog);
  assert.deepEqual(await dialog.getByRole("tab").allInnerTexts(), [
    "Design",
    "Build",
    "Open PR",
    "Review · Taster",
    "Review · Stopwatch",
    "Fix findings",
    "Fix conflicts",
  ]);
  await dialog
    .getByText(
      "Ducky adds only what is marked in the prompts: the name of the file of the design, the number of the pull request, its commit, the findings, the command of Ducky, the key of this task, the key for the name of the branch, the name of the branch on the code service and whether the worktree of a reviewer is new or shared.",
    )
    .waitFor();
  assert.deepEqual(
    [...new Set(await marks.allInnerTexts())],
    ["<file of the design>"],
  );
  await views("prompts");
  await button("Back").click();
  const design = await readPrompt("Design");
  assert(design.includes(defaultFormat));
  assert.match(design, /direction of the owner:\s+Round to what a kitchen/);
  assert(!design.includes("Use whole numbers."));
  const build = await readPrompt("Build");
  assert.match(build, /Then read the tech design in `<file of the design>`/);
  assert(!/kitchen|whole numbers/.test(build));
  console.log("the form keeps two texts, and shows the prompts of both bots");

  // The whole start needs no mouse, and two clicks start one designer.
  await scale();
  await mate("Cook").focus();
  await page.keyboard.press("Space");
  // What Cook does is between them.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  assert(await focused(toggle));
  await page.keyboard.press("Space");
  await line.waitFor({ state: "detached" });
  await page.keyboard.press("Space");
  await line.waitFor();
  await mate("Sage").waitFor();
  await button("Start Sage").click({ trial: true });
  await button("Start Sage").focus();
  await page.keyboard.press("Enter");
  await openLine("Design");
  await panel.getByText("Writing the design", { exact: true }).waitFor();
  await openLine("Agents");
  assert.equal(await sessions.count(), 1);
  await panel.getByText("You can approve the design once Sage").waitFor();
  assert.equal(await button("Approve and start Cook").count(), 0);
  await panel.getByRole("button", { name: "Stop here" }).waitFor();
  // The form is as before for the next start.
  await another();
  await pickBot("Cook");
  assert(await toggle.isChecked());
  assert.equal(await direction.inputValue(), "");

  // A start with a design can wait for a time. Its card says who does what.
  await scale();
  await pickBot("Cook");
  await direction.fill("Round to what a kitchen can measure.");
  await adjust();
  await dialog.getByLabel("Start later").check();
  await field("Agent to wait for").selectOption({ index: 1 });
  await button("Plan Sage").click();
  const card = dialog.locator(".plan-card");
  await card.getByText("Sage writes a design first.").waitFor();
  await card.getByText("The Chief of Staff approves it.").waitFor();
  await views("planned");
  console.log("a start with a design can wait for a time");
});
