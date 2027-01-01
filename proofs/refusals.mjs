import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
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

  // It goes from Needs you, and stays on the Overview.
  await item.getByRole("button", { name: /^Seen: Executor/ }).click();
  await item.waitFor({ state: "detached" });
  assert.equal(await rows.count(), 2);
});
