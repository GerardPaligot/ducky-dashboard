import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerProject } from "./lib/server.mjs";
import { contrast, useTheme } from "./lib/views.mjs";

// The commands of the owner that Ducky refused to a bot.

await proveDemo(async ({ page, base, map, narrow, fits, shot }) => {
  await page.goto(base + "/?demo#projects/clock");
  const refused = map.getByRole("region", { name: "Refused commands" });
  const rows = refused.locator(".event");
  await refused.waitFor();
  assert.deepEqual(
    (await rows.locator(".event-text").allInnerTexts()).map((t) => t.trim()),
    ["ducky pair", "ducky event"],
  );
  await rows
    .first()
    .getByText(/^Executor · /)
    .waitFor();
  await rows.first().getByText("Refused 2 times · 6m ago").waitFor();
  await rows.last().getByText("Refused once · 14m ago").waitFor();

  const says = "3 commands are only for you. The last one: ducky pair.";
  const item = map.locator(".session").filter({ hasText: says });
  await item.waitFor();
  for (const theme of ["light", "dark"]) {
    await useTheme(page, theme);
    for (const text of await refused.locator("b, small, .event-text").all())
      assert((await contrast(text)) >= 4.5);
    await item.scrollIntoViewIfNeeded();
    await shot("needs-" + theme);
    await refused.scrollIntoViewIfNeeded();
    await shot(theme);
  }
  await narrow();
  assert(await fits(map));
  await shot("narrow");

  // The item leads to the list, which is below the screen here.
  const isShown = () =>
    refused.evaluate((e) => {
      const { top } = e.getBoundingClientRect();
      return top >= 0 && top < innerHeight && e === document.activeElement;
    });
  await map.evaluate((e) => e.scrollIntoView());
  assert.equal(await isShown(), false);
  await item.getByRole("button", { name: /^Refused commands/ }).click();
  await page.waitForFunction(
    () =>
      document.activeElement?.getAttribute("aria-label") === "Refused commands",
  );
  assert(await isShown());
  await shot("narrow-list");

  // The panel has the same button. It goes from Needs you, and stays on the Overview.
  await page.setViewportSize({ width: 1500, height: 1000 });
  const panel = page.locator(".needs").getByRole("button", {
    name: /^Seen: Executor/,
  });
  await panel.scrollIntoViewIfNeeded();
  await shot("panel");
  await panel.click();
  await item.waitFor({ state: "detached" });
  await panel.waitFor({ state: "detached" });
  assert.equal(await rows.count(), 2);
});

// A long list, which the page reads only once while nothing is new.
await prove(async ({ page, base, map, shot }) => {
  const { projectId } = await answerProject(page);
  const at = new Date().toISOString();
  const refusals = Array.from({ length: 7 }, (_, i) => ({
    ...{ agentId: "agent-" + i, action: "pair", projectId, launch: "l" + i },
    ...{ at, lastAt: at, count: 1, seen: 1 },
  }));
  let reads = 0;
  await page.route("**/api/page/refusals?*", (route) => {
    reads++;
    return route.fulfill({ json: { refusals } });
  });
  await page.goto(base + "/#projects/" + projectId);
  const refused = map.getByRole("region", { name: "Refused commands" });
  const rows = refused.locator(".event");
  await refused.waitFor();
  assert.equal(await rows.count(), 5);
  await refused.getByRole("button", { name: "Show all" }).click();
  assert.equal(await rows.count(), 7);
  await refused.getByRole("button", { name: "Show less" }).click();
  assert.equal(await rows.count(), 5);
  await refused.scrollIntoViewIfNeeded();
  await shot("long");
  await page.clock.runFor(181_000);
  assert.equal(reads, 1);
});
