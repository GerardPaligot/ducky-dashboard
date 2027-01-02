import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerProject } from "./lib/server.mjs";

const inMinutes = (minutes) =>
  new Date(Date.now() + minutes * 60_000).toISOString();

// The page says when Ducky reads GitHub less often, why and until when. It is no problem.
await prove(async ({ page, base, map, button, shot, narrow, wide, fits }) => {
  const { synthetic, scoped, projectId } = await answerProject(page);
  synthetic.errors = {};
  const until = inMinutes(30);
  const use = { service: "GitHub", limit: 5000, until, used: 640 };
  const at = await page.evaluate(
    (date) =>
      new Date(date).toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      }),
    until,
  );
  synthetic.points = [{ ...use, level: "normal", left: 3000 }];
  await page.goto(base + "/");
  await map.getByRole("heading", { level: 1 }).waitFor();
  const notice = map.getByRole("status").filter({ hasText: "GitHub" });
  assert.equal(await notice.count(), 0);

  for (const [level, left, text] of [
    ["saving", 1320, `reads GitHub less often until ${at}, because 1,320 of`],
    ["reserve", 410, `only for workflows, plans, merges and your clicks until`],
    ["reached", 0, `Ducky can ask GitHub again at ${at}.`],
  ]) {
    synthetic.points = [{ ...use, level, left }];
    await button("Refresh").click();
    await notice.getByText(text).waitFor();
    assert.equal(await page.getByRole("alert").count(), 0);
    assert.equal(await page.getByText("Source notices").count(), 0);
    await shot(level);
    await narrow();
    assert(await fits(map), level + " is too wide for a phone.");
    await shot(level + "-phone");
    await wide();
  }

  // Refresh says it too, and still reads the rest.
  const asked = page.waitForRequest("**/api/page/overview?now=1");
  await button("Refresh").click();
  await asked;
  await page
    .locator(".toast")
    .getByText(`Ducky can ask GitHub again at ${at}.`)
    .waitFor();
  await shot("refresh");

  // It goes away with the end of the hour.
  synthetic.points = [{ ...use, level: "normal", left: 5000 }];
  await button("Refresh").click();
  await notice.waitFor({ state: "detached" });

  // A quiet project shows its last pull requests at once, with their age.
  scoped.pullsReadAt = inMinutes(-4);
  await page.goto(base + "/#projects/" + projectId);
  await map.getByText("This data is 4 minutes old.").waitFor();
  await shot("quiet");
  scoped.pullsReadAt = undefined;
  await button("Refresh").click();
  await map
    .getByText("This data is 4 minutes old.")
    .waitFor({ state: "detached" });
});

// Settings has the points of this hour.
await proveDemo(async ({ map, button, shot, narrow, fits }) => {
  await button("Settings").click();
  const title = map.getByRole("heading", { name: "GitHub", exact: true });
  await title.scrollIntoViewIfNeeded();
  await map.getByText("3,850 of 5,000 points left").waitFor();
  await map.getByText("Ducky used about 240 itself in this hour.").waitFor();
  await shot("settings");
  await narrow();
  await title.scrollIntoViewIfNeeded();
  assert(await fits(map), "Settings is too wide for a phone.");
  await shot("settings-phone");
});
