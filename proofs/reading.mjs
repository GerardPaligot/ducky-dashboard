import assert from "node:assert/strict";
import { sends } from "./lib/clicks.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later, tools } from "./lib/page.mjs";
import { snapshot, stays, worktree } from "./lib/worktrees.mjs";
import { useTheme } from "./lib/views.mjs";

// The folder where agents read a project is in use, so nothing offers to clean it. The
// owner can still select it alone and remove it. Everything is done with the keyboard.

const why =
  "Agents read the whole project here, and the next look uses it again. You can remove it when no agent works there.";
const partsOf = (page) => {
  const { map } = tools(page);
  const section = (name) =>
    map.locator(".section").filter({
      has: page.getByRole("heading", { name: new RegExp("^" + name) }),
    });
  return {
    map,
    ready: section("Ready to clean"),
    use: section("In use"),
    box: (name) => map.getByRole("checkbox", { name, exact: true }),
    all: map.getByRole("checkbox", { name: /^Select all/ }),
    bar: map.locator(".confirm"),
    async press(target, key = "Enter") {
      await target.click({ trial: true });
      await target.focus();
      await page.keyboard.press(key);
    },
  };
};

await prove(async ({ page, base, shot, narrow, wide, fits }) => {
  const { map, ready, use, box, all, bar, press } = partsOf(page);
  let rows = [
    worktree("one", "a"),
    worktree("look", "b", { reason: "look-over", taskIds: undefined }),
    worktree("reading", "c", {
      ...{ title: "Reading folder", group: "reading" },
      ...{ branch: undefined, reason: undefined },
    }),
    worktree("main", "4", {
      ...{ ...stays, group: "kept", main: true },
      note: "It is the main checkout.",
    }),
  ];
  let run = null;
  const sent = [];
  const asked = [];
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const { pathname, search } = new URL(request.url());
    if (request.method() === "POST") {
      const value = request.postDataJSON();
      sent.push([pathname, value]);
      if (pathname.endsWith("/dismiss-removal")) run = null;
      else {
        const ids = value.worktrees.map((w) => w.id);
        rows = rows.filter((w) => !ids.includes(w.id));
        run = {
          ...{ id: crypto.randomUUID(), place: value.place },
          results: value.worktrees.map((worktree) => ({
            ...{ worktree, state: "removed" },
          })),
        };
        // The page reads the end later, as from Ducky.
        const results = run.results.map((r) => ({ ...r, state: "removing" }));
        return route.fulfill({ json: { ...run, results } });
      }
      return route.fulfill({ json: { ok: true } });
    }
    if (pathname === "/api/page/worktree-run")
      return route.fulfill({ json: run });
    if (pathname === "/api/page/worktrees")
      return route.fulfill({ json: { worktrees: rows, errors: [] } });
    if (pathname === "/api/page/worktree-sizes") {
      asked.push(search);
      return route.fulfill({
        json: {
          sizes: { "/work/one": 9e7, ...(search && { "/work/reading": 3e8 }) },
          measuring: false,
        },
      });
    }
    if (pathname === "/api/page/update")
      return route.fulfill({ status: 404, json: {} });
    return route.fulfill({ json: snapshot });
  });
  await page.goto(base + "/#worktrees");
  await ready.getByText("App · Its look is over", { exact: true }).waitFor();
  assert.equal(await ready.getByText("Reading folder").count(), 0);
  assert.match(await ready.getByRole("heading").first().innerText(), /2$/);
  assert.match(await use.getByRole("heading").first().innerText(), /2$/);

  // Select all leaves it out, also when its section is open.
  await press(use.locator("summary, button").first());
  await use.getByText("App · " + why, { exact: true }).waitFor();
  await press(all, "Space");
  await bar.getByText("2 selected").waitFor();
  assert(!(await box("Reading folder").isChecked()));
  await press(all, "Space");
  assert.equal(await bar.count(), 0);

  // Alone, with its size.
  await press(box("Reading folder"), "Space");
  await bar.getByText("1 selected · 300 MB").waitFor();
  assert(asked.includes("?all=1"));
  for (const theme of ["dark", "light"]) {
    await useTheme(page, theme);
    await shot("selected-" + theme);
    await narrow();
    assert(await fits(map));
    await shot("selected-mobile-" + theme);
    await wide();
  }
  await sends(page, "/api/page/remove-worktrees", () =>
    press(bar.getByRole("button", { name: "Clean up 1 worktree" })),
  );
  await later(box("Reading folder"), { state: "detached" });
  const [[, value]] = sent;
  assert.deepEqual(
    value.worktrees.map((w) => [w.id, w.group]),
    [["/work/reading", "reading"]],
  );
  await ready.getByText("Task one").first().waitFor();
});

// The demo has both, and its numbers leave the folder out.
await proveDemo(async ({ page, base }) => {
  const { map, ready, use, box, all, press } = partsOf(page);
  await page.goto(base + "/?demo#worktrees");
  await ready.getByText(/Its look is over/).waitFor();
  await press(use.locator("summary, button").first());
  await use.getByText(why, { exact: false }).waitFor();
  await press(all, "Space");
  assert(await box("Look for cleanups").isChecked());
  assert(!(await box("Reading folder").isChecked()));
  assert.equal(await map.getByText("Size unknown").count(), 0);
});
