import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerProject } from "./lib/server.mjs";

// The most lines that the problem of a card takes.
const tallest = async (map) => {
  const problems = map.locator(".project-card > button .waiting");
  assert((await problems.count()) > 0);
  return problems.evaluateAll((all) =>
    Math.max(
      ...all.map((el) =>
        Math.round(
          el.clientHeight / parseFloat(getComputedStyle(el).lineHeight),
        ),
      ),
    ),
  );
};

// A project whose tool does not answer stays, says so, and starts nothing.
await proveDemo(async (demo) => {
  const { page, map, nav, dialog, now, button, shot, tabs, rows } = demo;
  const { narrow, fits, wide, openMore, newAgent } = demo;
  const count = nav.getByRole("button", { name: "Projects" }).locator("code");
  const before = await count.innerText();
  await button("Projects").click();
  await map.locator(".project-card").filter({ hasText: "notes" }).click();
  await button("Simulate: Paseo does not answer").click();
  const notice = map
    .getByRole("status")
    .filter({ hasText: "Paseo did not answer. Trying again." });
  await notice.waitFor();
  assert.doesNotMatch(await notice.innerText(), /Add project/);
  assert.equal(await count.innerText(), before);
  await shot("project-dark");
  await narrow();
  assert(await fits(map));
  await wide();
  await button("Light mode").click();
  await shot("project-light");
  await button("Dark mode").click();
  await tabs.getByText("Team").click();
  await map.locator(".agent").first().waitFor();
  await tabs.getByText("Tasks").click();
  await map
    .getByRole("button", { name: "Search inside a note" })
    .first()
    .click();
  await openMore();
  assert(await newAgent.isDisabled());
  assert(
    await dialog.getByRole("button", { name: "Reuse agent" }).isDisabled(),
  );
  await dialog.getByText("Paseo did not answer.").first().waitFor();
  await shot("task");
  await dialog.getByRole("button", { name: "Close" }).click();
  // The card of a task in progress says that it can be old.
  await page.evaluate(() => {
    location.hash = "#projects/recipes/tasks/example%2Frecipes%2340";
  });
  await now.getByText("Writing the code", { exact: true }).waitFor();
  await now.getByText("Paseo does not answer now.").waitFor();
  await shot("silent-task");
  await dialog.getByRole("button", { name: "Close" }).click();
  await button("Projects").click();
  const row = map.locator(".project-card");
  assert.equal(await row.count(), Number(before));
  await row.filter({ hasText: "No answer for now" }).first().waitFor();
  await shot("list");
  await narrow();
  assert(await fits(map));
  assert.equal(await tallest(map), 1);
  await shot("list-phone");
  await wide();
  // Orca also knows this project, so an agent can still start there.
  await row.filter({ hasText: "Browser" }).click();
  await notice.waitFor();
  await tabs.getByText("Tasks").click();
  const canStart = async () => {
    await rows.getByText("Fix native input").click();
    await openMore();
    await newAgent.waitFor();
    assert(await newAgent.isEnabled());
    await button("Close").click();
  };
  await canStart();
  await button("Simulate: Paseo answers again").click();
  await notice.waitFor({ state: "detached" });
  await canStart();
});

// The same on the live page, which hears of the end at a refresh, and what it says
// when a project is certainly not there.
await prove(async ({ page, base, map, dialog, button, ...more }) => {
  const { openTask, openMore, newAgent, shot, narrow, wide } = more;
  const { synthetic, scoped, projectId } = await answerProject(page);
  const [project] = synthetic.projects;
  const outage = { reason: "Orca did not answer.", blocked: true };
  synthetic.projects = scoped.projects = [{ ...project, outage }];
  const [source] = synthetic.sources;
  synthetic.sources = [{ ...source, orchestrators: [], outage }];
  await page.goto(base + "/#projects/" + projectId);
  await map
    .getByText(/^Orca did not answer\. Trying again\. There is no answer/)
    .waitFor();
  await shot("after-restart");
  await button("Projects").click();
  await map.getByText("Example project").click();
  synthetic.projects = scoped.projects = [project];
  await button("Refresh").click();
  await map.getByText("Orca did not answer").waitFor({ state: "detached" });

  // An answer that does not fit the link can be wrong, so the project stays at first.
  const wrong =
    "Git says that the GitHub repository of this project is example/other, and you linked example/app.";
  synthetic.projects = scoped.projects = [
    {
      ...project,
      outage: {
        ...{ reason: wrong, blocked: true },
        since: new Date().toISOString(),
      },
    },
  ];
  await button("Refresh").click();
  await map
    .getByRole("status")
    .filter({ hasText: wrong })
    .filter({ hasText: "Nothing starts here until then" })
    .waitFor();
  assert.equal(await map.getByText("Project unavailable.").count(), 0);
  await shot("wrong-answer");

  synthetic.projects = [];
  for (const [reason, text] of [
    ["workspace", "The workspace of this project is gone. Choose another one."],
    ["repository", wrong + " Set it back."],
    [undefined, "Its link was removed"],
    ["removed", "It is not in Ducky any more."],
  ]) {
    synthetic.unavailable = reason
      ? [
          {
            ...{ id: projectId, name: project.name, sourceId: "p1" },
            repository: project.repository,
            ...{ reason, detail: text },
          },
        ]
      : [];
    await button("Refresh").click();
    await map.getByText(text).waitFor();
    await map.getByText("Project unavailable.").waitFor();
    assert.equal(
      await button("Add project").count(),
      reason === "removed" ? 1 : 0,
    );
  }

  // The list says why a link is not there, and why a tool shows nothing.
  await button("Projects").click();
  synthetic.unavailable = [];
  const reason =
    "Paseo and Orca did not answer. Git could not read the GitHub address of this project.";
  const unread = { ...outage, reason };
  const folder = { ...source, orchestrators: [], outage: unread };
  synthetic.projects = [{ ...project, outage: unread }];
  synthetic.sources = [folder, { ...folder, id: "p2", name: "Empty" }];
  await button("Refresh").click();
  const actions = (name) => button("Actions for " + name);
  const menu = map.locator(".menu");
  await actions("Empty").waitFor();
  // The card stays short on every screen, and the menu says everything.
  assert.equal(await tallest(map), 1);
  await narrow();
  assert.equal(await tallest(map), 1);
  await actions("Empty").click();
  await menu.getByText(reason + " Trying again.").waitFor();
  await shot("long-reason-phone");
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  await wide();
  synthetic.projects = [];
  synthetic.sources = [source];
  synthetic.unavailable = [
    {
      ...{ id: projectId, name: project.name, sourceId: "p1" },
      repository: project.repository,
      ...{ reason: "workspace", detail: "The workspace is gone." },
    },
  ];
  await button("Refresh").click();
  await map.getByText("Not available", { exact: true }).waitFor();
  await shot("unavailable");
  // Its tasks can go to another workspace, from its menu.
  await actions(project.name).click();
  await menu.getByRole("button", { name: "Choose tasks" }).waitFor();
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  // Its page tells the whole reason.
  await map.getByText(project.name, { exact: true }).click();
  await map.getByText("The workspace is gone.").waitFor();

  // A run without a project needs the followed one, unless a tool only is silent.
  const investigate = async (sources, reason) => {
    synthetic.sources = sources;
    await button("Refresh").click();
    await openTask("Synthetic task");
    await openMore();
    assert(await newAgent.isDisabled());
    await dialog.getByText(reason).first().waitFor();
    await button("Close").click();
  };
  const other = { ...source, canStart: false };
  await investigate([other], "Add the project of DUCKY_REPOSITORY to Ducky");
  await investigate([{ ...other, canStart: true, outage }], outage.reason);
});
