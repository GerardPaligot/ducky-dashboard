import assert from "node:assert/strict";
import { withServices } from "../shared/services.ts";
import { prove, proveDemo } from "./lib/demo.mjs";
import { pairedDevice } from "./lib/page.mjs";

// A task list that two commands of the owner read and close. The demo runs no command.

const focused = (target) =>
  target.evaluate((el) => el === document.activeElement);

const formOf = ({ dialog }) => ({
  tasks: dialog.getByRole("group", { name: "Tasks", exact: true }),
  name: dialog.getByLabel("Name of the list"),
  list: dialog.getByLabel("List the tasks"),
  done: dialog.getByLabel("Mark as done (optional)"),
  rights: dialog.getByRole("checkbox", { name: /^I read these commands/ }),
  tryIt: dialog.getByRole("button", { name: "Try it" }),
});

const root = "/work/app";
const listId = "11111111-1111-4111-8111-111111111111";
const projectId = "22222222-2222-4222-8222-222222222222";
const saved = {
  ...{ id: listId, name: "Beds", list: "beds list", done: 'beds done "$1"' },
  ...{ writers: "team", revision: 3 },
  confirmedAt: "2026-01-01T00:00:00.000Z",
};

// A server with one project that has its own list, and an end that failed.
async function answer(page) {
  const posts = [];
  const server = { posts, commands: saved };
  const at = "2026-01-01T00:00:00.000Z";
  const task = {
    ...{ id: `mylist:${listId}:b1`, title: "Water the beds" },
    ...{ url: "javascript:alert(1)", labels: ["<b>wet</b>"] },
    projects: [{ id: listId, name: "Beds" }],
  };
  const overview = {
    ...{ agents: [], prs: [], errors: {}, tasks: [task] },
    held: [
      {
        ...{ projectId, agents: [], prs: [] },
        tasks: [{ id: task.id }],
        others: { prs: [], tasks: [] },
      },
    ],
    taskEnds: [
      {
        ...{ id: crypto.randomUUID(), taskId: task.id, projectId },
        ...{ title: task.title, createdAt: at, tries: 1 },
        url: "https://example.com/b1",
        state: { kind: "unknown", at, reason: "Look at the task first." },
      },
    ],
    projects: [
      withServices({
        ...{ id: projectId, name: "Beds", repository: "example/app" },
        ...{ sourceId: root, workspaceId: root, workspaceName: "Base" },
        tasks: { tracker: "mylist", id: listId },
      }),
    ],
    sources: [
      {
        ...{ id: root, name: "App", repository: "example/app" },
        ...{ orchestrators: ["paseo"], workspaceCount: 1 },
        workspaces: [{ id: root, name: "Base" }],
      },
    ],
  };
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const reply = (json, status = 200) => route.fulfill({ json, status });
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      posts.push([pathname, body]);
      if (pathname === "/api/page/save-commands") {
        const revision = (body.revision ?? 0) + 1;
        return reply({ id: body.id ?? listId, revision });
      }
      if (pathname === "/api/page/end-task") return reply({ ok: true });
      return reply({ error: "Not now. Nothing was changed." }, 409);
    }
    if (pathname === "/api/page/task-commands")
      return server.commands
        ? reply(server.commands)
        : reply({ error: "No commands now." }, 500);
    if (pathname === "/api/page/folder")
      return reply({
        ...{ id: root, name: "app", repository: "example/app", added: true },
        tools: [{ id: "paseo", known: true }],
        ...{ workspaces: [], links: [] },
      });
    if (pathname === "/api/page/task") return reply({ task, prs: [] });
    return reply(overview);
  });
  return server;
}

async function openServices({ button, dialog }) {
  await button("Projects").click();
  await button("Actions for Beds").click();
  await button("Services").click();
  await dialog.getByRole("heading", { name: "Services of Beds" }).waitFor();
}

// A new project with its own list, with the keyboard only.
const adding = proveDemo(async (demo) => {
  const { page, dialog, button, pickFolder, shot } = demo;
  const { fits, map, narrow, wide } = demo;
  const { keyboard } = page;
  const { done, list, name, rights, tasks, tryIt } = formOf(demo);
  await button("Projects").click();
  await button("Add project").click();
  await pickFolder("garden");
  const radio = dialog.getByRole("radio", { name: "My own list" });
  const change = tasks.getByRole("button", { name: "Change tasks" });
  await change.press("Enter");
  // Never chosen for the owner.
  assert.equal(await radio.isChecked(), false);
  await radio.focus();
  await keyboard.press("Space");
  await tasks.getByText("Write your commands").waitFor();
  const add = dialog.locator(".primary");
  assert(await add.isDisabled());
  assert(await tryIt.isDisabled());

  await name.focus();
  await keyboard.type("Beds");
  await keyboard.press("Tab");
  assert(await focused(list));
  await keyboard.type("node ~/bin/beds.mjs list");
  await keyboard.press("Tab");
  assert(await focused(done));
  await keyboard.type('node ~/bin/beds.mjs done "$1"');
  // The line says which step is left, then the name with its service.
  await tasks.getByText("Confirm your commands", { exact: true }).waitFor();
  await name.fill("");
  await tasks.getByText("Name your list", { exact: true }).waitFor();
  await name.fill("Beds");
  await rights.focus();
  await keyboard.press("Space");
  await tasks.locator("b", { hasText: /^Beds$/ }).waitFor();
  await tasks.locator("small", { hasText: /^My own list$/ }).waitFor();
  assert(await tryIt.isEnabled());
  assert(await add.isEnabled());

  // A change of a command asks again, and a change of the name does not.
  await name.press("End");
  await keyboard.type(" of the garden");
  assert(await rights.isChecked());
  await list.press("End");
  await keyboard.type(" --all");
  assert.equal(await rights.isChecked(), false);
  assert(await add.isDisabled());
  await rights.focus();
  await keyboard.press("Space");
  await keyboard.press("Tab");
  assert(await focused(tryIt));
  await keyboard.press("Enter");
  const said = dialog.getByRole("status").filter({ hasText: "4 tasks" });
  await said.getByText("1 line was not understood:").waitFor();
  await said.getByText("Line 5: `title` is missing.").waitFor();
  await said.getByText("Show the wind of the next hours").waitFor();
  assert(await focused(tryIt), "The button keeps the focus.");
  await tryIt.scrollIntoViewIfNeeded();
  await shot("tried-dark");
  await narrow();
  assert(await fits(dialog));
  await name.scrollIntoViewIfNeeded();
  await shot("form-narrow-dark");
  await tryIt.scrollIntoViewIfNeeded();
  await shot("tried-narrow-dark");
  await wide();

  await add.press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await map.getByText("Beds of the garden").first().waitFor();
  await map.getByText("Show the wind of the next hours").first().waitFor();
});

// What needs the owner, and the button on the screen of a task.
const ending = proveDemo(async (demo) => {
  const { page, base, dialog, shot, map } = demo;
  const { fits, narrow, wide } = demo;
  const { keyboard } = page;
  const visit = async (address) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + address);
  };
  await visit("projects/kites");
  await map.getByText("Mark as done failed").first().waitFor();
  await shot("project-dark");
  await narrow();
  assert(await fits(map));
  await shot("project-narrow-dark");
  await wide();
  const taskAt = async (id) =>
    visit(
      "projects/kites/tasks/" +
        encodeURIComponent("mylist:b0000000-0000-4000-8000-000000000001:" + id),
    );
  await taskAt("k4");
  const end = dialog.getByRole("region", { name: "Mark as done" });
  await end.getByText("The file is open in another program.").waitFor();
  await shot("failed-dark");
  await narrow();
  assert(await fits(dialog));
  await shot("failed-narrow-dark");
  await wide();
  const again = end.getByRole("button", { name: "Try again" });
  await again.focus();
  await keyboard.press("Enter");
  await end.waitFor({ state: "hidden" });

  // Its list does not say what blocks this one, so it is not Ready and can still start.
  await taskAt("k3");
  await dialog
    .getByText("Ducky does not know what blocks this task.")
    .waitFor();
  assert(
    await dialog
      .getByRole("button", { name: "Start", exact: true })
      .isEnabled(),
  );
  await dialog.getByText("idea", { exact: true }).waitFor();
  const mark = dialog.getByRole("button", { name: "Mark as done" });
  await mark.focus();
  await keyboard.press("Enter");
  const ask = dialog.getByRole("group", { name: /^Mark this task as done/ });
  await ask.waitFor();
  assert(await focused(ask.getByRole("button", { name: "Mark as done" })));
  // Start stays the only main button.
  assert.deepEqual(await dialog.locator(".task-now .primary").allInnerTexts(), [
    "Start",
  ]);
  await shot("ask-dark");
  // A cancel changes nothing and gives the focus back.
  await keyboard.press("Tab");
  await keyboard.press("Enter");
  await ask.waitFor({ state: "hidden" });
  assert(await focused(mark));
  await keyboard.press("Enter");
  await ask.waitFor();
  await keyboard.press("Enter");
  await dialog.getByText("Completed").first().waitFor();
});

// The commands are saved first. When the project is refused after that, a new try sends the
// same list again and makes no second one.
const saving = prove(async (demo) => {
  const { page, base, button, dialog, map, shot } = demo;
  const { list, name, rights, tasks } = formOf(demo);
  const server = await answer(page);
  // The first read fails.
  server.commands = undefined;
  await page.goto(base);
  await openServices(demo);
  await tasks.getByRole("button", { name: "Change tasks" }).click();
  const unread = tasks.getByRole("alert");
  await unread.getByText("No commands now.").waitFor();
  assert.match(await unread.getAttribute("class"), /failed/);
  await shot("unread-dark");
  server.commands = saved;
  await unread.getByRole("button", { name: "Retry" }).click();
  await name.waitFor();
  assert.equal(await list.inputValue(), "beds list");
  assert(
    await dialog.getByRole("radio", { name: "I and my team" }).isChecked(),
  );
  // Without a change, there is nothing to confirm.
  assert.equal(await rights.isChecked(), false);
  assert(await button("Save").isEnabled());
  await list.fill("beds list --all");
  assert(await button("Save").isDisabled());
  await tasks.getByText("Confirm your commands", { exact: true }).waitFor();
  await rights.check();
  await button("Save").click();
  await dialog.getByRole("alert").getByText("Not now.").waitFor();
  await button("Try again").click();
  await dialog.getByRole("alert").getByText("Not now.").waitFor();
  const saves = server.posts.filter(
    ([path]) => path === "/api/page/save-commands",
  );
  assert.deepEqual(
    saves.map(([, body]) => [body.id, body.revision, body.list]),
    [[listId, 3, "beds list --all"]],
  );
  const links = server.posts.filter(
    ([path]) => path === "/api/page/change-services",
  );
  assert.equal(links.length, 2);
  for (const [, body] of links)
    assert.deepEqual(body.tasks, { tracker: "mylist", id: listId });
  await button("Cancel").click();

  // The link of the card says where it goes, as the one in the head of the screen.
  await page.goto(
    base +
      `/#projects/${projectId}/tasks/` +
      encodeURIComponent(`mylist:${listId}:b1`),
  );
  const card = dialog.getByRole("region", { name: "Mark as done" });
  const link = card.getByRole("link", { name: "Open My own list" });
  await link.waitFor();
  assert.equal(await link.getAttribute("href"), "https://example.com/b1");
  // Its arrow is on the same line.
  const arrow = await link.locator("svg").boundingBox();
  const { height, y } = await link.boundingBox();
  assert(arrow.y >= y && arrow.y + arrow.height <= y + height);
  assert(height < 30);
  await shot("end-link-dark");
  await page.goto("about:blank");

  // A command that may have worked asks first.
  await page.goto(base + "/#projects/" + projectId);
  // The list has no page of its own, so its name is no link.
  const meta = page.locator(".project-meta");
  await meta.getByText("My own list", { exact: true }).waitFor();
  assert.equal(await meta.getByRole("link", { name: /own list/ }).count(), 0);
  assert.equal(await meta.locator('a[href=""]').count(), 0);
  const row = map.locator(".session").filter({ hasText: "Water the beds" });
  await row.getByText("Ducky does not know if Mark as done worked").waitFor();
  await row.getByRole("button", { name: "Try again" }).click();
  const ask = row.getByRole("group", { name: /^It can have worked already/ });
  await ask.getByRole("button", { name: "Run it again" }).click();
  const sent = () =>
    server.posts.filter(([path]) => path === "/api/page/end-task");
  for (let i = 0; i < 50 && !sent().length; i++) await page.waitForTimeout(20);
  assert.deepEqual(
    sent().map(([, { tries, type }]) => [type, tries]),
    [["try", 1]],
  );
});

// A paired device sees the item without its buttons, and never a command.
const device = prove(async (demo) => {
  const { page, base, button, dialog, map, shot } = demo;
  const { list, rights, tasks } = formOf(demo);
  const asked = [];
  await answer(page);
  page.on("request", (r) => asked.push(new URL(r.url()).pathname));
  const address = await pairedDevice(page, base);
  await page.goto(address);
  await openServices(demo);
  await tasks.getByRole("button", { name: "Change tasks" }).click();
  const radio = dialog.getByRole("radio", { name: /^My own list/ });
  assert(await radio.isDisabled());
  await dialog.getByText("Only on the computer of Ducky.").waitFor();
  assert.equal(await list.count(), 0);
  assert.equal(await rights.count(), 0);
  await shot("device-dark");
  await button("Cancel").click();
  await page.goto(address + "/#projects/" + projectId);
  const row = map.locator(".session").filter({ hasText: "Water the beds" });
  await row.getByText("Ducky does not know if Mark as done worked").waitFor();
  assert.equal(await row.getByRole("button", { name: "Try again" }).count(), 0);
  assert.equal(
    await row.getByRole("button", { name: "I closed it" }).count(),
    0,
  );
  await row.getByRole("button").first().click();
  await dialog.getByText("<b>wet</b>", { exact: true }).waitFor();
  assert.equal(await dialog.locator('a[href^="javascript"]').count(), 0);
  assert.equal(
    await dialog.getByRole("button", { name: "Mark as done" }).count(),
    0,
  );
  assert(!asked.includes("/api/page/task-commands"));
});

await Promise.all([adding, ending, saving, device]);
