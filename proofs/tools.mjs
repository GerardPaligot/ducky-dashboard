import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerProject } from "./lib/server.mjs";
import { toolList } from "./lib/tools.mjs";
import { areaViewsOf, viewsOf } from "./lib/views.mjs";

const terminal =
  "Orca can only open Sample Terminal in a terminal, so Ducky cannot read its answers.";

const newBot = async ({ page, map, button, dialog }) => {
  await page.locator(".project-tabs").getByText("Team").click();
  await map.getByRole("button", { name: "New bot", exact: true }).click();
  await dialog.getByLabel("Name").waitFor();
  assert(await button("Create bot").isVisible());
};

// The tools of both orchestrators, with one that has a problem and one without accounts,
// models or costs.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, field, provider, nav } = demo;
  const { attention, narrow, wide, fits, openTask, openLine } = demo;
  const views = viewsOf(demo);
  const area = areaViewsOf(demo);
  const offered = () =>
    provider
      .locator("option")
      .evaluateAll((all) => all.map((o) => [o.textContent, o.disabled]));
  const usual = [
    ["Claude", false],
    ["Codex", false],
    ["Sample", false],
  ];

  await page.goto(demo.base + "/?demo#projects/browser");
  await newBot(demo);
  await provider.locator("option", { hasText: "Sample" }).waitFor({
    state: "attached",
  });
  assert.deepEqual(await offered(), usual);
  await field("Orchestrator").selectOption("orca");
  await dialog.getByText(terminal).waitFor();
  assert.deepEqual(await offered(), [...usual, ["Sample Terminal", true]]);
  // The owner can change something there, and ask again from the form.
  await button("Check again").click();
  await button("Check again").waitFor();
  await dialog.getByText(terminal).waitFor();
  await provider.selectOption("sample");
  await dialog
    .getByText(
      "Orca does not list the accounts of Sample, so Ducky uses the active one.",
    )
    .waitFor();
  await dialog.getByText(/^This tool gives no list of models, so/).waitFor();
  await views("list");
  await page.keyboard.press("Escape");

  // What its agent used is unknown, and never 0.
  await openTask("Note what I harvest");
  const cost = await openLine("Cost and results");
  await cost.locator(".cost-total").getByText("Unknown").waitFor();
  assert.doesNotMatch(await cost.innerText(), /\$/);
  await area("cost", cost);
  await page.keyboard.press("Escape");

  // One card for the tool that a plan waits for.
  const card = page
    .getByRole("complementary", { name: "Needs you" })
    .getByRole("button")
    .filter({ hasText: "Tool missing" });
  assert.equal(await card.count(), 1);
  await card.click();
  await dialog.getByRole("heading", { name: "Sample Old" }).waitFor();
  await dialog.getByText("Count the empty pots").waitFor();
  await button("Check again").click();
  await button("Check again").waitFor();
  const gone = dialog.getByText(/^Paseo does not have Sample Old now\./);
  await gone.waitFor();
  await views("missing");
  await page.keyboard.press("Escape");
  await nav.getByRole("button", { name: "Settings" }).click();
  const sample = map.locator(".quota-account").filter({ hasText: "Sample" });
  await sample.getByText("Unknown").waitFor();
  await narrow();
  assert(await fits(map));
  await wide();
});

// The reason of the chosen tool is below Provider, once, and goes away after a check.
await prove(async (live) => {
  const { page, base, dialog, button, provider, narrow, fits, shot } = live;
  await answerProject(page);
  const old = "Codex is too old for a chat in Paseo. Update it.";
  const [claude, codex] = toolList.tools;
  let chosen = { ...codex, problem: old };
  const sent = [];
  await page.route(/\/api\/page\/(check-tool$|tools\?)/, (route) => {
    if (route.request().method() === "POST") {
      sent.push(route.request().postDataJSON());
      chosen = codex;
    }
    return route.fulfill({ json: { tools: [claude, chosen] } });
  });
  await page.route("**/api/page/accounts?**", (route) =>
    chosen.problem
      ? route.fulfill({ status: 409, json: { error: old } })
      : route.fallback(),
  );
  await page.goto(base);
  await live.attention("Example project");
  await newBot(live);
  const problem = dialog.getByText(old);
  await problem.waitFor();
  assert.equal(await problem.count(), 1);
  const [above, field] = [problem, provider].map((l) => l.boundingBox());
  const [{ y }, { y: top, height }] = await Promise.all([above, field]);
  assert(y >= top + height && y < top + height + 40);
  assert.equal(await button("Retry").count(), 0);
  await problem.scrollIntoViewIfNeeded();
  await shot("too-old");
  await narrow();
  assert(await fits(dialog));
  await problem.scrollIntoViewIfNeeded();
  await shot("too-old-phone");
  const accounts = page.waitForRequest("**/api/page/accounts?**");
  await button("Check again").click();
  await problem.waitFor({ state: "hidden" });
  assert.deepEqual(sent, [{ orchestrator: "paseo", provider: "codex" }]);
  await accounts;
});

// A list that Ducky could not read leaves the choice as it is, until the owner tries again.
await prove(async (live) => {
  const { page, base, dialog, button, provider, narrow, fits, shot } = live;
  await answerProject(page);
  let fails = true;
  await page.route("**/api/page/tools?**", (route) =>
    fails
      ? route.fulfill({
          status: 502,
          json: { error: "Ducky could not read the tools of Paseo." },
        })
      : route.fulfill({ json: toolList }),
  );
  await page.goto(base);
  await live.attention("Example project");
  await newBot(live);
  const problem = dialog.getByText("Ducky could not read the tools of Paseo.");
  await problem.waitFor();
  assert.equal(await provider.locator("option").count(), 1);
  await narrow();
  assert(await fits(dialog));
  await shot("failed-phone");
  fails = false;
  await button("Try again").click();
  await problem.waitFor({ state: "hidden" });
  // The message goes away when the read starts, before its answer.
  await provider.locator("option").nth(1).waitFor({ state: "attached" });
  assert.equal(await provider.locator("option").count(), 2);
});

// A tool that Paseo could not name is not offered, and nothing says that it is gone.
await prove(async (live) => {
  const { page, base, dialog, provider } = live;
  await answerProject(page);
  const [claude, codex] = toolList.tools;
  await page.route("**/api/page/tools?**", (route) =>
    route.fulfill({
      json: { tools: [claude, { ...codex, unread: true }] },
    }),
  );
  await page.goto(base);
  await live.attention("Example project");
  await newBot(live);
  await provider.locator("option", { hasText: "Claude" }).waitFor({
    state: "attached",
  });
  assert.equal(await provider.inputValue(), "codex");
  assert.equal(await dialog.getByText(/does not have Codex now/).count(), 0);
});
