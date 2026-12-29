import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { areaViewsOf } from "./lib/views.mjs";

// What each bot says that it checked, in the task, on a computer and on a phone.
const taskAt = (number, line = "") =>
  `projects/plants/tasks/${encodeURIComponent("example/plants#" + number)}${line}`;

await proveDemo(async (demo) => {
  const { page, base, dialog, now, narrow, wide, fits, openLine } = demo;
  const { keyboard } = page;
  const area = areaViewsOf(demo);
  const visit = async (address) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + address);
    await now.waitFor();
  };
  const reports = dialog.getByRole("region", { name: "Reports", exact: true });
  const rows = reports.getByRole("list", { name: "Reports" }).locator("> li");
  const states = () => rows.locator(".status").allTextContents();
  const line = dialog
    .locator("details.task-line > summary")
    .filter({ has: page.getByRole("heading", { name: "Reports" }) });

  for (const [size, resize] of [
    ["computer", wide],
    ["phone", narrow],
  ]) {
    await resize();
    // Every bot sent one. One of them knows an older commit, and has not checked everything.
    await visit(taskAt(89));
    await line.getByText("3 reports · 1 not all checked").waitFor();
    // With the keyboard.
    await line.focus();
    await keyboard.press("Enter");
    await rows.nth(2).locator("summary").waitFor();
    assert.deepEqual(await states(), ["Not all checked", "Checked", "Checked"]);
    assert.deepEqual(await rows.locator("summary > small").allTextContents(), [
      "About an older commit",
      "About an older commit · 2 findings",
      "About the last commit",
    ]);
    // A text only shows once its row is open.
    const why = rows
      .first()
      .getByText("The task does not say which room counts.");
    assert.equal(await why.isVisible(), false);
    await keyboard.press("Tab");
    const first = rows.first().locator("summary");
    assert(await first.evaluate((el) => el === document.activeElement));
    await keyboard.press("Enter");
    await why.waitFor();
    await rows.first().getByText("npm test -- rooms").waitFor();
    assert(await fits(dialog), size);
    await area("reports-" + size, reports);

    // A bot that ended without a report, and the one that the final check asked.
    await visit(taskAt(116, "/reports"));
    await rows.nth(1).locator("summary").waitFor();
    await line
      .getByText("2 reports · 1 not all checked · 1 without a report")
      .waitFor();
    assert.deepEqual(await states(), [
      "No report",
      "Not all checked",
      "Checked",
    ]);
    // Its pull request was merged, so only the last check knows the commit.
    assert.deepEqual(await rows.locator("summary > small").allTextContents(), [
      "About the last commit · No finding",
      "About the last commit · No finding",
    ]);
    assert.equal(await rows.first().locator("summary").count(), 0);
    assert(await fits(dialog), size);
    await area("missing-" + size, reports);
    // A second click closes the line, and a button in the decisions opens it again.
    await line.click();
    await reports.waitFor({ state: "hidden" });
    await openLine("Decisions");
    const decisions = dialog.getByRole("region", {
      name: "Decisions",
      exact: true,
    });
    await decisions.getByText("Ask a reviewer", { exact: true }).click();
    const asked = decisions.getByRole("region", { name: "What it asked for" });
    await asked.getByText(/A test of the page would prove it/).waitFor();
    await asked.getByText("Checked", { exact: true }).waitFor();
    await decisions
      .getByText("Its agent ended, so a new final check follows.")
      .waitFor();
    assert(await fits(dialog), size);
    await area("asked-" + size, decisions);
    await asked.getByRole("button", { name: "See the reports" }).click();
    await reports.waitFor();
    assert(await line.evaluate((el) => el === document.activeElement));
  }

  // Without a bot that ended, there is no line.
  await visit(taskAt(92));
  assert.equal(await line.count(), 0);
});
