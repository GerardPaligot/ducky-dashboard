import assert from "node:assert/strict";
import { noteIn } from "./lib/clicks.mjs";
import { prove } from "./lib/demo.mjs";

// An account with several workspaces. The owner chooses one before any search.
await prove(async (tools) => {
  const { page, base, dialog, button, shot, narrow, fits } = tools;
  const root = "/work/fresh";
  let chosen;
  let refusal;
  let held;
  const asked = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const answer = (json, status = 200) => route.fulfill({ json, status });
    if (request.method() === "POST") {
      await held?.promise;
      if (refusal) return answer({ error: refusal }, 409);
      chosen = request.postDataJSON().id;
      asked.push(request.postDataJSON());
      return answer({ ok: true });
    }
    if (url.pathname === "/api/page/task-places")
      return answer({
        places: [
          { id: "1", name: "Sample team" },
          { id: "2", name: "Another team" },
        ],
        ...{ chosen, fixed: false },
      });
    if (url.pathname === "/api/page/task-lists") {
      asked.push("search");
      return answer({
        lists: [{ id: "7", name: "List of " + chosen, kind: "project" }],
      });
    }
    if (url.pathname === "/api/page/folders")
      return answer({
        ...{ id: "/work", name: "~/work" },
        folders: [{ id: root, name: "fresh", git: true, added: false }],
      });
    if (url.pathname === "/api/page/folder")
      return answer({
        ...{ id: root, name: "fresh", repository: "example/fresh" },
        added: false,
        tools: [{ id: "paseo", known: true }],
        ...{ workspaces: [], links: [] },
      });
    return answer({
      ...{ agents: [], prs: [], tasks: [], projects: [] },
      ...{ sources: [], errors: {} },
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
  // The choice shows at once, and stays usable. A refusal brings the old one back.
  held = Promise.withResolvers();
  await place.selectOption("Another team");
  assert.equal(await place.inputValue(), "2");
  assert(await place.isEnabled());
  held.resolve();
  await noteIn(dialog).getByText(refusal).waitFor();
  assert.equal(await place.inputValue(), "");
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
