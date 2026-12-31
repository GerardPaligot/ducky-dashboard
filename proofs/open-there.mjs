import assert from "node:assert/strict";
import { prove } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { answerOverview } from "./lib/server.mjs";

// Open, on an agent of another computer: the page says that Orca still tries, then that it
// opened, or why not and where to look. An agent of this Mac keeps its own answer.
await prove(async ({ page, base, shot }) => {
  const overview = await answerOverview(page);
  const [sample] = overview.agents;
  const computer = "computer-1a2b3c4d";
  const agent = (id, title) => ({
    ...{ ...sample, id, title, orchestrator: "orca", canOpen: true },
    ...{ url: undefined, status: "waiting", taskId: undefined },
  });
  Object.assign(overview, {
    computers: [
      { id: computer, name: "Garage", state: "ready", tools: ["orca"] },
    ],
    agents: [
      agent(computer + "_one", "Work on the total"),
      agent("two", "Work of this Mac"),
    ],
    errors: {},
  });
  let held = Promise.withResolvers();
  const asked = [];
  await page.route("**/api/action", async (route) => {
    asked.push(route.request().postDataJSON());
    await route.fulfill(await held.promise);
  });
  const toast = page.locator(".toast");
  const open = (title) =>
    page
      .locator(".session")
      .filter({ hasText: title })
      .getByRole("button", { name: "Open in Orca" })
      .first()
      .click();
  await page.goto(base);

  await open("Work on the total");
  const tries = toast.getByText(
    "Orca still tries to show “Work on the total”.",
  );
  await later(tries);
  held.resolve({ json: { id: computer + "_one" } });
  await toast.getByText("Opened in Orca", { exact: true }).waitFor();
  console.log("a slow Orca is said to still try");

  const error =
    "This conversation was closed in Orca. Look for “Work on the total” in the workspace “Example” in Orca on this Mac, below Garage.";
  held = Promise.withResolvers();
  held.resolve({ status: 409, json: { error } });
  await open("Work on the total");
  await toast.getByText(error).waitFor();
  await shot("refused");
  // An answer in time leaves no late words after it.
  await page.clock.runFor(3000);
  assert.equal(await tries.count(), 0);
  console.log("a refusal says why, and where to look");

  held = Promise.withResolvers();
  await open("Work of this Mac");
  await page.clock.runFor(3000);
  assert.equal(await toast.getByText(/still tries/).count(), 0);
  held.resolve({ json: { id: "two" } });
  await toast.getByText("Opened in Orca", { exact: true }).waitFor();
  assert.deepEqual(asked, [
    ...Array(2).fill({ type: "open", id: computer + "_one" }),
    { type: "open", id: "two" },
  ]);
  console.log("an agent of this Mac opens as before");
});
