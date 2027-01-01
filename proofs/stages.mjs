import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { viewsOf } from "./lib/views.mjs";
import { stageTools } from "./lib/stages.mjs";

const computer = { width: 1440, height: 900 };
// How high the screen of any task can be before a line is open.
const highest = { computer: 965, phone: 1200 };

// `row` is what the list of the project says, if it is not the label of the card alone.
// It is null for a step of a plan, which is not in that list.
// `lines` are all the lines, in their order, and `more` counts what else needs the owner.
const stages = [
  {
    ...{ name: "not-started", at: ["plants", 92], label: "Ready" },
    path: "Code later, Pull request later, Review later, Final check later, Merged later",
    ...{
      says: ["nothing blocks it"],
      main: "Start",
      lines: ["Cost and results"],
    },
  },
  {
    ...{ name: "coding", at: ["plants", 83], label: "Writing the code" },
    path: "Code now, Pull request later, Final check later, Merged later",
    says: ["Botanist is working.", /^\d+h ago$/],
    row: null,
  },
  {
    ...{
      name: "coding-listed",
      at: ["recipes", 40],
      label: "Writing the code",
    },
    path: "Code now, Pull request later, Review later, Merged later",
    says: ["Cook is working."],
  },
  {
    ...{ name: "in-review", at: ["recipes", 32], label: "Reviewing #42" },
    path: "Code done, Pull request done, Review now, Merged later",
    says: ["1 of 2 reviewers finished. Stopwatch is working."],
  },
  {
    ...{ name: "needs-you", at: ["plants", 87], label: "Needs you" },
    path: "Code done, Pull request done, Review done, Final check waits for you, Merged later",
    says: ["Must the photos also leave the backup?", "Data would be lost."],
    main: "Send to the author",
    others: ["New final check", "Merge plants #97"],
  },
  {
    // As much as a task can have.
    ...{ name: "largest", at: ["plants", 104], label: "Needs you" },
    path: "Code done, Review done, Pull request done, Final check waits for you, Merged later",
    says: ["Must the plan keep both"],
    main: "Send to the author",
    others: ["New final check", "Merge plants #105"],
    lines: [
      ...["Decisions", "Proof", "Reports", "Review comments", "Screens"],
      ...["Pull requests", "Steps", "Agents", "Cost and results", "History"],
    ],
    results: [
      ...["3 decisions · 5 final checks", "22 findings", "14 images"],
      "7 reports · 2 not all checked · 1 without a report",
      ...["Needs you · 9 of 10 done", "PR #105 open (12)"],
    ],
  },
  {
    ...{ name: "ready", at: ["plants", 89], label: "Ready to merge" },
    path: "Code done, Pull request done, Review done, Final check done, Merged waits for you",
    says: ["No comment is open, and CI passed.", "See all 2 pairs"],
    main: "Merge plants #99",
  },
  {
    ...{ name: "merged", at: ["plants", 88], label: "Merged by Ducky" },
    path: "Code done, Pull request done, Review done, Final check done, Merged done",
    says: ["Look at the icon on your phone"],
    ...{ main: "Mark as done", others: ["Open #98"], row: "" },
    lines: [
      ...["Cost and results", "Decisions", "Pull requests", "Steps", "Agents"],
      "History",
    ],
  },
  {
    // Its worktree is still there.
    ...{ name: "completed", at: ["notes", 9], label: "Completed", path: "" },
    ...{ others: ["Remove its worktrees"], row: "" },
  },
  {
    ...{ name: "stopped", at: ["recipes", 34], label: "Workflow stopped" },
    path: "Code done, Pull request done, Review waits for you, Merged later",
    says: ["Choose a Claude account that is signed in."],
    ...{ main: "Resume", row: null },
  },
  {
    ...{ name: "conflicts", at: ["recipes", 37], label: "Workflow stopped" },
    path: "Code done, Pull request waits for you, Review done, Merged later",
    says: ["The conflicts are still there", "Has conflicts"],
    ...{ main: "Resume", row: "Workflow stopped · Conflicts", more: 1 },
  },
  {
    ...{ name: "design", at: ["recipes", 38], label: "Design to review" },
    path: "Code waits for you, Pull request later, Review later, Merged later",
    ...{ says: ["Written by"], main: "Read the design" },
  },
  {
    ...{ name: "finding", at: ["songs", 62], label: "Waits for you" },
    path: "Code done, Review waits for you, Pull request later, Merged later",
    says: ["1 finding has no answer."],
    main: "Send again",
    others: ["Open the pull request anyway"],
  },
  {
    ...{ name: "secret", at: ["songs", 63], label: "Waits for you" },
    path: "Code done, Review done, Pull request waits for you, Merged later",
    ...{ says: ["A commit has a secret."], main: "See the finding" },
  },
  {
    ...{ name: "asks", at: ["plants", 112], label: "Needs your answer" },
    path: "Work waits for you, Final check later, Completed later",
    says: ["May the comparison have a service that is not free?"],
    main: "Send to the agent",
  },
  {
    ...{ name: "kept", at: ["plants", 113], label: "Kept open" },
    path: "Work done, Final check done, Completed later",
    says: ["asks for the numbers of a whole week", /^Ducky asks you again on/],
    others: ["Ask for more", "Complete the task"],
  },
  {
    ...{ name: "result", at: ["plants", 114], label: "Result ready" },
    path: "Work done, Final check waits for you, Completed later",
    says: ["This repository is public, so you read the comment first."],
    ...{ main: "Complete the task", others: ["Ask for more"] },
  },
  {
    ...{ name: "idea", at: ["plants", 121], label: "Do a smaller version" },
    path: "Evaluation waits for you, Completed later",
    says: ["only a list on the phone fits this project", "Goes against one"],
    ...{
      main: "Start the work",
      others: ["Complete the task", "Leave it open"],
    },
    results: ["1 evaluation"],
  },
  {
    ...{ name: "ended", at: ["plants", 110], label: "Completed", row: "" },
    path: "Work done, Final check done, Completed done",
    says: ["Ducky completed it, after the final check of its result."],
    results: ["1 result · 1 check of it"],
  },
  {
    // Without a workflow, from its agents.
    ...{ name: "agents", at: ["notes", 19], label: "To read", row: "" },
    path: "Code waits for you, Pull request later, Review later, Merged later",
    says: ["Show the best notes first", "Needs an answer", "Not pushed"],
    ...{ main: "See its last message", more: 2 },
  },
  {
    // Without a workflow, from its pull request.
    ...{ name: "pull", at: ["notes", 11], label: "Ready to merge", row: "" },
    path: "Code done, Pull request done, Review done, Merged waits for you",
    says: ["#17"],
    main: "Merge notes #17",
    others: ["Address feedback", "See the comments"],
  },
];

const addressOf = ([project, number], line = "") =>
  `projects/${project}/tasks/tasks/${encodeURIComponent(`example/${project}#${number}`)}${line}`;

// Each stage, on a computer and on a phone.
await proveDemo(async (demo) => {
  const { page, base, dialog, now, narrow, fits } = demo;
  const { isInView, opened, screen } = stageTools(demo);
  const wide = () => page.setViewportSize(computer);
  const views = viewsOf({ ...demo, wide });
  const isShort = async (limit, name) => {
    assert.equal(await opened().count(), 0);
    const height = await dialog.evaluate((el) => el.scrollHeight);
    assert(height <= limit, `${name} is ${height} pixels high.`);
    assert(await fits(dialog), name);
  };

  await wide();
  for (const stage of stages) {
    const { name, at, label, path, says = [], main, others = [] } = stage;
    const { row = label, lines, more = 0, results = [] } = stage;
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + addressOf(at));
    await now.getByText(label, { exact: true }).waitFor();
    for (const text of says) await now.getByText(text).first().waitFor();
    for (const text of results)
      await dialog.getByText(text, { exact: true }).waitFor();
    // The worktrees are read on their own time.
    if (others.length)
      await now
        .getByRole(/^Open #/.test(others[0]) ? "link" : "button", {
          name: others[0],
          exact: true,
        })
        .waitFor();
    const shown = await screen();
    assert.equal(shown.label, label, name);
    assert.equal(shown.path, path, name);
    assert.deepEqual(shown.mains, main ? [main] : [], name);
    assert.deepEqual(shown.others, others, name);
    assert(shown.mains.length <= 1 && shown.others.length <= 2, name);
    assert.equal(shown.needs.length, more, name);
    if (lines) assert.deepEqual(shown.lines, lines, name);
    // The list behind the task says the same. The dialog hides it from the roles.
    if (row !== null) {
      const title = await dialog.getByRole("heading", { level: 2 }).innerText();
      const listed = page
        .locator(".project-task")
        .filter({ has: page.getByText(title, { exact: true }) });
      await listed.waitFor({ state: "attached" });
      assert.deepEqual(
        await listed.locator(".task-state").allTextContents(),
        row ? [row] : [],
        name,
      );
    }

    await isShort(highest.computer, name);
    await narrow();
    await isShort(highest.phone, name + " on a phone");
    if (main) assert(await isInView(now.locator(".primary")), name);
    await wide();
    await views(name);
  }
});

// The keyboard, the dialogs, the links and the other ways to a task.
await proveDemo(async (demo) => {
  const { page, base, dialog, now, button, rows, openTask, map } = demo;
  const { focused, isInView, opened, reach, screen, summary } =
    stageTools(demo);
  const { keyboard } = page;
  const visit = async (address) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + address);
  };
  const press = async (target) => {
    await reach(target);
    await keyboard.press("Enter");
  };
  const cancel = async () => {
    await press(button("Cancel"));
    await now.waitFor();
  };
  const areOpen = async (...names) =>
    assert.deepEqual(await opened().allTextContents(), names);
  await page.setViewportSize(computer);

  // The focus comes back to the button that opened a dialog, and what was open still is.
  await visit(addressOf(["plants", 89]));
  await now.waitFor();
  await press(summary("Steps"));
  await dialog.getByRole("region", { name: "Steps", exact: true }).waitFor();
  await focused(summary("Steps"));
  await press(now.getByText("More", { exact: true }));
  await press(button("New agent"));
  await button("Cancel").waitFor();
  await cancel();
  await focused(button("New agent"));
  await areOpen("Steps");
  const merge = button("Merge plants #99");
  await press(merge);
  await dialog.getByRole("heading", { name: "Merge plants #99" }).waitFor();
  await cancel();
  await focused(merge);
  await areOpen("Steps");
  assert(await button("New agent").isVisible());

  // The main button. The line stays, and the focus goes to the card.
  await visit(addressOf(["plants", 87]));
  await now.waitFor();
  await press(summary("Steps"));
  await press(button("Send to the author"));
  await now.getByText("Finishing the work", { exact: true }).waitFor();
  await focused(now);
  await areOpen("Steps");

  // A link opens its line, and only this one.
  for (const [at, line, name] of [
    [["plants", 104], "/decisions", "Decisions"],
    [["plants", 88], "/costs", "Cost and results"],
  ]) {
    await visit(addressOf(at, line).replace("/tasks/tasks/", "/tasks/"));
    await focused(summary(name));
    await areOpen(name);
    assert(await isInView(summary(name)), name);
  }
  await visit(addressOf(["plants", 88], "/unknown"));
  await now.waitFor();
  await areOpen();

  // Tab goes on after an open line, and after the last one.
  await visit(addressOf(["plants", 104]));
  await now.waitFor();
  for (const [name, next] of [
    ["Agents", summary("Cost and results")],
    ["History", button("Close")],
  ]) {
    await press(summary(name));
    const inside = dialog
      .getByRole("region", { name, exact: true })
      .locator("button:visible, a:visible, summary:visible");
    await inside.first().waitFor();
    await reach(inside.last());
    await keyboard.press("Tab");
    await focused(next);
  }

  // The same screen from the project, from the search and from what needs the owner.
  const close = async () => {
    await button("Close").click();
    await dialog.waitFor({ state: "detached" });
  };
  const needs = page.getByRole("complementary", { name: "Needs you" });
  for (const [project, title, isListed] of [
    ["plants", "Compare the services for the weather", true],
    ["notes", "Search in every note"],
  ]) {
    await visit(`projects/${project}/tasks`);
    await rows.getByText(title, { exact: true }).click();
    const expected = await screen();
    await close();
    await openTask(title);
    assert.deepEqual(await screen(), expected, title + " from the search");
    await close();
    if (!isListed) continue;
    await needs.getByRole("button").filter({ hasText: title }).click();
    assert.deepEqual(await screen(), expected, title + " from Needs you");
    await close();
  }
  await map.waitFor();
});
