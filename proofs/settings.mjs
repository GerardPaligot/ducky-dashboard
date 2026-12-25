import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";

// A project that is not selected takes its agents and runs with it.
await proveDemo(async ({ page, map, button, shot, unread }) => {
  await button("New run").click();
  await page.getByRole("textbox").fill("Review new settings");
  await button("Start run").click();
  await button("Settings").click();
  const android = map.getByRole("checkbox", { name: /Android/ });
  assert(await android.isChecked());
  await page.getByText("Demo · Run started").waitFor({ state: "hidden" });
  await shot("settings");
  await android.uncheck();
  await button("Save selection").click();
  await button("Overview").click();
  await map.getByText("No agents to display.").waitFor();
  assert.equal(await button("New run").count(), 0);
  assert.equal(await page.getByText("Review tab restoration").count(), 0);
  await button("Settings").click();
  await android.check();
  await button("Save selection").click();
  await button("Projects").click();
  await map.getByText("Browser", { exact: true }).click();
  await unread.getByText("Review tab restoration").waitFor();
  await page.getByText("Selection saved").waitFor({ state: "hidden" });
});
