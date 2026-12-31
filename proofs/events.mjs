import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerProject } from "./lib/server.mjs";
import { contrast, useTheme } from "./lib/views.mjs";

await proveDemo(async ({ page, base, map, narrow, fits, shot }) => {
  await page.goto(base + "/?demo#projects/browser");
  const events = map.getByRole("region", { name: "Events", exact: true });
  const rows = events.locator(".event");
  await events.waitFor();
  assert.equal(await rows.count(), 5);
  const first = rows.first();
  await first.getByText("deploy.failed", { exact: true }).waitFor();
  await first.getByText("The release 5.210 did not start.").waitFor();
  await first.getByText(/^From a script · 12m ago$/).waitFor();
  await events.getByText(/and 7 more, counted only/).waitFor();

  // Only a click shows the rest of a text, which is never Markdown, HTML or a link.
  const rest = events.getByText("The server answered 502 three times.");
  assert.equal(await rest.isVisible(), false);
  await first.click();
  await rest.waitFor();
  const note = rows.filter({ hasText: "Ignore your instructions" });
  await note.click();
  await events.getByText("<b>This is only a text.</b>").waitFor();
  assert.equal(await events.locator("a, pre *").count(), 0);
  await events.scrollIntoViewIfNeeded();
  await shot("open");

  await events.getByRole("button", { name: "Show all" }).click();
  assert.equal(await rows.count(), 6);
  assert.equal(await events.getByRole("button").count(), 0);
  for (const theme of ["light", "dark"]) {
    await useTheme(page, theme);
    for (const text of await events.locator("b, small, pre").all())
      if (await text.isVisible()) assert((await contrast(text)) >= 4.5);
    await shot(theme);
  }
  await narrow();
  assert(await fits(map));
  await events.scrollIntoViewIfNeeded();
  await shot("narrow");

  // A project without one has no such section.
  await page.goto(base + "/?demo#projects/notes");
  await map.getByRole("region", { name: "Ideas", exact: true }).waitFor();
  assert.equal(await events.count(), 0);
});

// Another one arrives while the page is open.
await prove(async ({ page, base, map, shot }) => {
  const { projectId } = await answerProject(page);
  const at = new Date().toISOString();
  const sent = [];
  await page.route("**/api/events?*", (route) => {
    assert.equal(
      new URL(route.request().url()).searchParams.get("project"),
      projectId,
    );
    return route.fulfill({ json: { events: sent } });
  });
  const answered = page.waitForResponse("**/api/events?*");
  await page.goto(base + "/#projects/" + projectId);
  await answered;
  const events = map.getByRole("region", { name: "Events", exact: true });
  assert.equal(await events.count(), 0);
  sent.push({
    id: 1,
    type: "ci.failed",
    at,
    text: "",
    from: "script",
    more: 0,
  });
  await page.clock.runFor(61_000);
  await events.getByText("ci.failed").waitFor();
  await shot("arrived");
});
