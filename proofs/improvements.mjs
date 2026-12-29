import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { areaViewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

// The author corrects the bugs, and the owner reads the improvements and sends some. The
// demo plays the server, so nothing here starts an agent. Each step uses the keyboard only.

const focused = (at) => at.evaluate((el) => el === document.activeElement);

await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, tabs, narrow, wide, fits } = demo;
  const { openLine } = demo;
  const views = areaViewsOf(demo);
  const { keyboard } = page;
  const press = async (at, key = "Enter") => {
    await at.focus();
    await keyboard.press(key);
  };
  const said = (text) =>
    page.locator(".toast").filter({ hasText: text }).waitFor();
  const visit = async (hash) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + hash);
  };

  // The choice of a project, and its closed line.
  const line = workflowIn(page).line("Findings");
  const what = line.choice("What does it correct?");
  await visit("projects/recipes");
  await tabs.getByText("Workflow").click();
  await line.summary.waitFor();
  assert.doesNotMatch(await line.state.innerText(), /missing tests/);
  await line.open();
  await what.is("Correct everything");
  await press(what.value("Correct bugs and missing tests"));
  await said("Choice saved");
  await what.is("Correct bugs and missing tests");
  assert(await focused(what.value("Correct bugs and missing tests")));
  await line.stateIs("bugs and missing tests");
  await views("choice", map, what.group);
  await press(what.value("Correct everything"), "Space");
  await what.is("Correct everything");
  await later(page.locator(".toast"), { state: "hidden" });
  assert.doesNotMatch(await line.state.innerText(), /missing tests/);

  const list = dialog.getByRole("list", { name: "Improvements to read" });
  const heading = dialog.getByRole("heading", { name: "Improvements to read" });
  const items = list.locator("> li");
  const sent = list.getByText("Sent to the author", { exact: true });
  const send = dialog.getByRole("button", { name: /^Send to the author/ });
  const comments = dialog.locator("[data-line=comments] > summary");
  const opened = dialog.locator("[data-line=comments] > :not(summary)");
  const kinds =
    "1 bug corrected · 1 missing test corrected · 3 improvements to read";

  // Opens a proof with the keyboard, and reads both of its texts.
  async function readProof(area, texts) {
    const proof = area.locator("details.proof").first();
    assert.equal(await proof.locator("dl").isVisible(), false);
    await press(proof.locator("summary"));
    for (const text of texts)
      await proof.getByText(text, { exact: true }).waitFor();
  }

  // In Ducky. On a phone, everything works the same.
  const found = dialog.getByRole("region", { name: "Findings in Ducky" });
  const findings = found.getByRole("list", { name: "Findings", exact: true });
  for (const phone of [false, true]) {
    if (phone) await narrow();
    await visit("projects/songs/tasks/example%2Fsongs%2367");
    await openLine("Review comments");
    await comments.getByText(kinds).waitFor();
    // A phone cuts the closed line, so the open one says it whole.
    const whole = opened.getByText(kinds, { exact: true });
    await whole.waitFor({ state: phone ? "visible" : "hidden" });
    await items.nth(2).waitFor();
    // What was corrected comes before what is only to read.
    const tops = await Promise.all(
      [findings, list].map(async (at) => (await at.boundingBox()).y),
    );
    assert(tops[0] < tops[1]);
    assert.equal(await items.count(), 3);
    assert.equal(await findings.locator("> li").count(), 2);
    await findings.getByText("Bug", { exact: true }).waitFor();
    await findings.getByText("Missing test", { exact: true }).waitFor();
    // Nobody has to do something about an improvement.
    assert.equal(await found.getByText("Open", { exact: true }).count(), 0);
    await readProof(findings, ["Ran", "Result"]);
    if (phone) {
      assert(await fits(dialog));
    } else await views("ducky", dialog, findings);
    assert(await send.isDisabled());
    await press(list.getByRole("checkbox").nth(0), "Space");
    await press(list.getByRole("checkbox").nth(2), "Space");
    await button("Send to the author (2)").waitFor();
    if (!phone) await views("ducky-chosen", dialog, heading);
    await press(button("Send to the author (2)"));
    await said("The author corrects them soon");
    assert(await focused(heading));
    await sent.nth(1).waitFor();
    assert.equal(await sent.count(), 2);
    assert.equal(await list.getByRole("checkbox").count(), 1);
    // The author ended, and the last one is still there.
    await later(findings.locator("> li").nth(3));
    await comments.getByText("2 improvements corrected").waitFor();
    await comments.getByText("1 improvement to read").waitFor();
  }
  await wide();

  // On the pull request. Ducky has the words of a bot that sent a report.
  for (const phone of [false, true]) {
    if (phone) await narrow();
    await visit("projects/recipes/tasks/example%2Frecipes%2343");
    await openLine("Review comments");
    await comments.getByText(kinds).waitFor();
    await list
      .getByRole("checkbox", { name: "The two styles for the print" })
      .waitFor();
    const quiet = list.getByRole("checkbox", {
      name: "Stopwatch, improvement 1",
    });
    await quiet.waitFor();
    const link = list.getByRole("link", { name: /^Read it on GitHub/ });
    assert.equal(await link.count(), 1);
    assert.match(await link.getAttribute("href"), /pull\/51$/);
    if (phone) assert(await fits(dialog));
    await press(quiet, "Space");
    if (!phone) await views("pull", dialog, heading);
    await press(button("Send to the author (1)"));
    await said("The author corrects them soon");
    assert(await focused(heading));
    await sent.waitFor();
    assert.equal(await list.getByRole("checkbox").count(), 2);
    await comments.getByText("2 improvements to read").waitFor();
    // The proof is only in the report.
    await openLine("Reports");
    const report = dialog
      .getByRole("list", { name: "Reports" })
      .locator("> li")
      .filter({ hasText: "Taster" });
    await press(report.locator("> details > summary"));
    await readProof(report, ["Steps", "Result"]);
    if (!phone) await views("report", dialog, report);
  }
  await wide();
});
