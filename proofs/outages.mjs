import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerProject } from "./lib/server.mjs";

// A project whose tool does not answer stays, says so, and starts nothing.
await proveDemo(async (demo) => {
  const { map, nav, dialog, button, shot, tabs, rows } = demo;
  const { narrow, fits, wide } = demo;
  const count = nav.getByRole("button", { name: "Projects" }).locator("code");
  const before = await count.innerText();
  await button("Projects").click();
  await map.locator(".project-list").filter({ hasText: "notes" }).click();
  await button("Simulate: Paseo does not answer").click();
  const notice = map
    .getByRole("status")
    .filter({ hasText: "Paseo did not answer. Trying again." });
  await notice.waitFor();
  assert.doesNotMatch(await notice.innerText(), /Local projects/);
  assert.equal(await count.innerText(), before);
  await shot("project-dark");
  await narrow();
  assert(await fits(map));
  await wide();
  await button("Light mode").click();
  await shot("project-light");
  await button("Dark mode").click();
  await tabs.getByText("Agents").click();
  await map.locator(".agent").first().waitFor();
  await tabs.getByText("Tasks").click();
  await map
    .getByRole("button", { name: "Search inside a note" })
    .first()
    .click();
  assert(await dialog.getByRole("button", { name: "New agent" }).isDisabled());
  assert(
    await dialog.getByRole("button", { name: "Reuse agent" }).isDisabled(),
  );
  await dialog.getByText("Paseo did not answer.").first().waitFor();
  await shot("task");
  await dialog.getByRole("button", { name: "Close" }).click();
  await button("All projects").click();
  const row = map.locator(".project-list");
  assert.equal(await row.count(), Number(before));
  await row.filter({ hasText: "Paseo did not answer." }).first().waitFor();
  await shot("list");
  // Orca also knows this project, so an agent can still start there.
  await row.filter({ hasText: "Browser" }).click();
  await notice.waitFor();
  const canStart = async () => {
    await rows.getByText("Fix native input").click();
    await button("New agent").waitFor();
    assert(await button("New agent").isEnabled());
    await button("Close").click();
  };
  await canStart();
  await button("Simulate: Paseo answers again").click();
  await notice.waitFor({ state: "detached" });
  await canStart();
});

// The same on the live page, which hears of the end at a refresh, and what it says
// when a project is certainly not there.
await prove(async ({ page, base, map, button, shot }) => {
  const { synthetic, scoped, projectId } = await answerProject(page);
  const [project] = synthetic.projects;
  const outage = { reason: "Orca did not answer.", blocked: true };
  synthetic.projects = scoped.projects = [{ ...project, outage }];
  synthetic.sources = [];
  await page.goto(base + "/#projects/" + projectId);
  await map
    .getByText(/^Orca did not answer\. Trying again\. There is no answer/)
    .waitFor();
  await shot("after-restart");
  await button("All projects").click();
  await map.getByText("Example project").click();
  synthetic.projects = scoped.projects = [project];
  await button("Refresh").click();
  await map.getByText("Orca did not answer").waitFor({ state: "detached" });

  synthetic.projects = [];
  for (const [reason, text] of [
    ["workspace", "Its workspace is gone"],
    ["repository", "is not the GitHub repository"],
    [undefined, "Its link was removed"],
    ["disabled", "It is disabled in Local projects."],
  ]) {
    synthetic.unavailable = reason
      ? [{ id: projectId, name: project.name, reason }]
      : [];
    await button("Refresh").click();
    await map.getByText(text).waitFor();
    await map.getByText("Project unavailable.").waitFor();
    assert.equal(
      await button("Open Local projects").count(),
      reason === "disabled" ? 1 : 0,
    );
  }
  await shot("disabled");

  // Each link that chooses the projects of Ducky opens their page.
  const opened = map.getByRole("heading", { level: 1, name: "Local projects" });
  await button("Open Local projects").click();
  await opened.waitFor();
  await button("Projects").click();
  await button("0 projects enabled").click();
  await opened.waitFor();
  await button("Overview").click();
  await map.getByRole("button", { name: /^Choose projects/ }).click();
  await opened.waitFor();
});
