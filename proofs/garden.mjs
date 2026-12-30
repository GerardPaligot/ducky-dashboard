import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { partsOf } from "./lib/project.mjs";
import { answerProject } from "./lib/server.mjs";
import { areaViewsOf, contrast, useTheme } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

const title = "Cleanups";
const first = "One place that writes an amount of water";
const second = "A sentence about dates that the types enforce";

const parts = (demo) => {
  const { page, map } = demo;
  const { area, enter, focused, named } = partsOf(demo);
  const card = page.getByRole("dialog", { name: title, exact: true });
  const asked = area("Needs you")
    .locator(".attention")
    .filter({ hasText: title });
  return {
    ...{ area, asked, card, enter, focused },
    line: workflowIn(page).line(title),
    garden: area(title),
    corrections: page.getByRole("region", { name: "Your corrections" }),
    cleanup: (name) => card.locator("ol > li").filter({ hasText: name }),
    inCard: (name) => card.getByRole("button", { name, exact: true }),
    tab: (name) => named(name).click(),
    async openCard() {
      await enter(asked);
      await card.waitFor();
      await page.waitForFunction(
        (el) => el.contains(document.activeElement),
        await card.elementHandle(),
      );
    },
  };
};

const readable = async (area) => {
  for (const target of await area
    .locator("p, h3, h4, small, code, .status, button:enabled")
    .all())
    if (await target.isVisible())
      assert((await contrast(target)) >= 4.5, await target.innerText());
};

// From Needs you to the pull request of each cleanup, with the keyboard.
await proveDemo(async (demo) => {
  const { page, map, dialog, button } = demo;
  const { asked, card, cleanup, enter, focused, garden } = parts(demo);
  const { corrections, inCard, line, openCard, tab } = parts(demo);
  const area = areaViewsOf(demo);
  await page.evaluate(() => {
    location.hash = "projects/plants";
  });
  await asked.getByText("2 cleanups to decide", { exact: true }).waitFor();
  await openCard();

  // All that a decision needs.
  const one = cleanup(first);
  const two = cleanup(second);
  for (const part of [
    "It is in 10 places.",
    "src/water/amount.ts:12",
    "Way Check",
    "File scripts/check-amounts.mjs",
    "Write each amount of water in the same way.",
    "Open work changes the same files:",
  ])
    await one.getByText(part).first().waitFor();
  await one.getByRole("link", { name: /97/ }).waitFor();
  assert.equal(await two.getByText("Open work changes").count(), 0);
  await two.getByText("PlantDate in src/dates.ts").waitFor();
  await enter(one.getByRole("button", { name: "Show 2 more" }));
  assert.equal(
    await one
      .getByRole("list", { name: "Places of cleanup 1" })
      .getByRole("listitem")
      .count(),
    10,
  );
  await readable(card);
  await area("card", card);
  await useTheme(page, "light");
  await readable(card);
  await useTheme(page, "dark");

  // New words are saved before the owner can accept them.
  const what = card.getByLabel("What to do in cleanup 1");
  const mine = "Keep only the function in src/water/amount.ts.";
  await what.fill("Read ~/notes/water.md first.");
  await one.getByText("Save your text first.").waitFor();
  assert(await inCard("Accept cleanup 1").isDisabled());
  const save = inCard("Save the text of cleanup 1");
  await enter(save);
  await one.getByRole("alert").getByText("a path of this computer").waitFor();
  await what.fill(mine);
  await page.keyboard.press("Escape");
  await card.waitFor({ state: "detached" });
  await openCard();
  assert.equal(await what.inputValue(), mine);
  await enter(save);
  await save.waitFor({ state: "detached" });
  assert.equal(await what.inputValue(), mine);

  // A refusal can be taken back.
  await enter(inCard("Refuse cleanup 2"));
  await two.getByText("Refused", { exact: true }).waitFor();
  await enter(inCard("Refuse cleanup 2"));
  await two.getByText("To decide", { exact: true }).waitFor();
  await enter(inCard("Refuse cleanup 2"));
  await two.getByText("Refused", { exact: true }).waitFor();
  await focused(inCard("Refuse cleanup 2"));
  // One click changes the mind of the owner.
  const form = dialog.getByRole("heading", { name: "Do an accepted cleanup" });
  await enter(inCard("Accept cleanup 2"));
  await form.waitFor();
  await page.keyboard.press("Escape");
  await two.getByText("To decide", { exact: true }).waitFor();
  await enter(inCard("Refuse cleanup 2"));
  await two.getByText("Refused", { exact: true }).waitFor();

  // The form has this cleanup only. A form that starts nothing leads back.
  const accept = () => enter(inCard("Accept cleanup 1"));
  await accept();
  await form.waitFor();
  await page.keyboard.press("Escape");
  await card.waitFor();
  await accept();
  await form.waitFor();
  await demo.pickBot("Gardener");
  const prompt = await demo.readPrompt();
  for (const part of [mine, "never merge", "scripts/check-amounts.mjs"])
    assert(prompt.includes(part), part);
  assert(!prompt.includes("PlantDate"));
  await area("form", dialog);
  await button("Start Gardener").click();
  await dialog.waitFor({ state: "hidden" });
  await asked.waitFor({ state: "detached" });

  // The line of the workflow follows it to its pull request.
  await tab("Workflow");
  await line.stateIs("An agent does a cleanup");
  await line.open();
  const look = garden.getByRole("button", { name: "Look for cleanups" });
  assert(await look.isDisabled());
  await area("working", map, garden);
  await later(garden.getByText(/^#\d+ has the cleanup/));
  await readable(garden);
  await area("written", map, garden);
  const starts = line.choice("When does it look?");
  await starts.value("After 20 merges").click();
  await starts.is("After 20 merges");
  await line.stateIs("After 20 merges");
  await garden.getByLabel("After how many merges?").selectOption("5");
  await line.stateIs("After 5 merges");
  await enter(look);
  await garden.getByText("The Gardener reads the project").waitFor();
  await later(garden.getByText("Nothing to clean"));

  // "Never again" is beside each correction, and can be taken back.
  await workflowIn(page).line("Rules from the reviews").open();
  const nevers = corrections.getByRole("button", { name: "Never again" });
  await nevers.first().waitFor();
  assert.equal(await nevers.count(), 2);
  await enter(nevers.first());
  await nevers.first().and(page.locator("[aria-pressed=true]")).waitFor();
  await page.getByText("Demo · An agent will read it").waitFor();
  await enter(nevers.last());
  await nevers.last().and(page.locator("[aria-pressed=false]")).waitFor();
  await readable(corrections);
  await area("corrections", map, corrections);
});

// The same on a phone, up to the form, and with the keyboard too.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, fits, narrow, shot } = demo;
  const { asked, card, corrections, enter } = parts(demo);
  const { focused, inCard, openCard } = parts(demo);
  await narrow();
  await page.evaluate(() => {
    location.hash = "projects/plants";
  });
  await asked.waitFor();
  assert(await fits(map));
  await openCard();
  assert(await fits(card));
  await shot("phone-card");
  await enter(inCard("Accept cleanup 2"));
  await dialog
    .getByRole("heading", { name: "Do an accepted cleanup" })
    .waitFor();
  assert(await fits(dialog));
  await shot("phone-form");
  await page.keyboard.press("Escape");
  await card.waitFor();
  await page.keyboard.press("Escape");
  await card.waitFor({ state: "detached" });

  // The screen of a task shows what the owner wrote about its work only.
  await page.goto("about:blank");
  await page.goto(
    `${base}/?demo#projects/plants/tasks/${encodeURIComponent("example/plants#87")}`,
  );
  await corrections.getByText("Use “Remove”").waitFor();
  assert.equal(await corrections.getByRole("listitem").count(), 1);
  await corrections.scrollIntoViewIfNeeded();
  assert(await fits(dialog));
  await shot("phone-task");
  const never = corrections.getByRole("button", { name: "Never again" });
  for (const pressed of [true, false]) {
    await enter(never);
    await never.and(page.locator(`[aria-pressed=${pressed}]`)).waitFor();
    await focused(never);
    for (const part of [dialog, corrections, never]) assert(await fits(part));
    await shot("phone-never-" + (pressed ? "on" : "off"));
  }
});

// What Ducky cannot read says so where the owner decides, and one click reads it again.
await prove(async (demo) => {
  const { page, base, shot } = demo;
  const { card, corrections, enter } = parts(demo);
  const { projectId, synthetic } = await answerProject(page);
  synthetic.errors = {};
  const at = new Date().toISOString();
  const look = crypto.randomUUID();
  synthetic.garden = {
    looks: [
      {
        ...{ id: look, projectId, createdAt: at, pulls: [], read: at },
        state: { kind: "proposed", at },
      },
    ],
    cleanups: [
      {
        ...{ id: crypto.randomUUID(), projectId, look, createdAt: at },
        ...{ kind: "unused", title: "One old file", wrong: "Nobody uses it." },
        ...{ what: "Remove it.", gain: "Less to read.", risk: "Nothing." },
        places: [{ file: "src/old.ts" }],
        rule: { how: "check", text: "No unused file.", file: "check.mjs" },
        state: { kind: "proposed", at },
      },
    ],
    starts: [],
  };
  const ended = crypto.randomUUID();
  synthetic.completions = [
    {
      ...{ id: ended, projectId, taskId: "123", title: "Example task" },
      ...{ createdAt: at, events: [{ kind: "finished", at, result: "Done." }] },
    },
  ];
  let isDown = true;
  const asked = [];
  const answer = (address, error, json) =>
    page.route(address, (route) => {
      asked.push(route.request().url());
      return route.fulfill(
        isDown ? { status: 502, json: { error } } : { json },
      );
    });
  const work = [{ pull: 42, branch: "demo", files: ["src/old.ts"] }];
  await answer("**/api/garden?*", "No open work.", { work, unread: 0 });
  await answer("**/api/lessons/corrections?*", "No corrections.", [
    {
      ...{ id: "check:1", at, kind: "check", said: "Use one zone." },
      ...{ never: false, used: false, runId: ended },
    },
  ]);
  await page.goto(`${base}/#projects/${projectId}/workflow`);
  await workflowIn(page).line("Rules from the reviews").open();
  const again = (area) => area.getByRole("button", { name: "Try again" });
  await corrections.getByRole("alert").getByText("No corrections.").waitFor();
  await shot("unread-corrections");
  isDown = false;
  await enter(again(corrections));
  await corrections.getByText("Use one zone.").waitFor();
  assert.equal(await corrections.getByRole("alert").count(), 0);
  isDown = true;
  await workflowIn(page).line(title).open();
  await page.getByRole("button", { name: "See the cleanup" }).click();
  await card.getByRole("alert").getByText("No open work.").waitFor();
  await shot("unread-work");
  isDown = false;
  await enter(again(card));
  await card.getByText("Open work changes the same files:").waitFor();
  assert.equal(await card.getByRole("alert").count(), 0);

  // A task that needs no pull request has its own corrections too, without a workflow.
  await page.goto("about:blank");
  await page.goto(`${base}/#projects/${projectId}/tasks/123`);
  await corrections.getByText("Use one zone.").waitFor();
  assert(asked.at(-1).includes(ended));
});
