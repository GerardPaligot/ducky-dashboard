import assert from "node:assert/strict";
import { prove } from "./lib/demo.mjs";

// An account with several workspaces. The owner chooses one before any search.
await prove(async (tools) => {
  const { page, base, dialog, button, shot, narrow, fits } = tools;
  const root = "/work/fresh";
  let chosen;
  let refusal;
  const asked = [];
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const answer = (json, status = 200) => route.fulfill({ json, status });
    if (request.method() === "POST") {
      if (refusal) return answer({ error: refusal }, 409);
      chosen = request.postDataJSON().id;
      asked.push(request.postDataJSON());
      return answer({ ok: true });
    }
    if (url.pathname === "/api/task-places")
      return answer({
        places: [
          { id: "1", name: "Sample team" },
          { id: "2", name: "Another team" },
        ],
        ...{ chosen, fixed: false },
      });
    if (url.pathname === "/api/task-lists") {
      asked.push("search");
      return answer({
        lists: [{ id: "7", name: "List of " + chosen, kind: "project" }],
      });
    }
    if (url.pathname === "/api/folders")
      return answer({
        ...{ id: "/work", name: "~/work" },
        folders: [{ id: root, name: "fresh", git: true, added: false }],
      });
    if (url.pathname === "/api/folder")
      return answer({
        ...{ id: root, name: "fresh", repository: "example/fresh" },
        added: false,
        tools: [{ id: "paseo", known: true }],
        ...{ workspaces: [], links: [] },
      });
    return answer({
      ...{ agents: [], prs: [], issues: [], tasks: [], projects: [] },
      ...{ sources: [], errors: {}, csrf: "proof" },
    });
  });
  await page.goto(base);
  await button("Add project").click();
  await dialog.getByRole("button", { name: /^fresh Git repository/ }).click();
  await button("Change tasks").click();
  await dialog.getByLabel("Asana", { exact: true }).check();
  const place = dialog.getByRole("combobox", { name: "Asana workspace" });
  await place.waitFor();
  assert.equal(await place.inputValue(), "");
  await dialog.getByRole("searchbox").waitFor({ state: "detached" });
  await narrow();
  assert(await fits(dialog));
  await shot("workspaces-phone");
  assert.deepEqual(asked, []);
  refusal = "The Asana workspace cannot change while a project uses it.";
  await place.selectOption("Another team");
  await dialog.locator("p.failed").getByText(refusal).waitFor();
  await shot("workspaces-refused");
  refusal = undefined;
  await place.selectOption("Another team");
  await dialog.getByRole("button", { name: /^List of 2/ }).waitFor();
  assert.deepEqual(asked, [{ tracker: "asana", id: "2" }, "search"]);
  await place.selectOption("Sample team");
  await dialog.getByRole("button", { name: /^List of 1/ }).click();
  // Without a project, the choice can still change.
  await button("Change tasks").click();
  await place.waitFor();
  assert.equal(await place.inputValue(), "1");
  await shot("workspaces");
});
