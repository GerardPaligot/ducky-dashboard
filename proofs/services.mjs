import assert from "node:assert/strict";
import { withServices } from "../shared/services.ts";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerProject } from "./lib/server.mjs";

const focused = (target) =>
  target.evaluate((el) => el === document.activeElement);

const servicesOf = ({ map, dialog, page, button }) => ({
  part: map.getByRole("region", { name: "Services" }),
  line: (name) => dialog.getByRole("group", { name, exact: true }),
  // Opens the form from the menu of a card.
  async openForm(name) {
    await button("Projects").click();
    await button("Actions for " + name).click();
    await button("Services").click();
    await dialog
      .getByRole("heading", { name: "Services of " + name })
      .waitFor();
  },
  async openProject(name) {
    await button("Projects").click();
    await map
      .locator(".project-card")
      .filter({ has: page.getByText(name, { exact: true }) })
      .getByRole("button")
      .first()
      .click();
  },
});

// The column, a pause, and what the menu shows.
const column = proveDemo(async (demo) => {
  const { page, map, nav, dialog, button, shot } = demo;
  const { wide, narrow, fits, tabs } = demo;
  const { part, openProject } = servicesOf(demo);
  const row = (name) => part.getByRole("listitem").filter({ hasText: name });
  await openProject("Browser");
  for (const name of ["Paseo", "Orca", "Asana", "GitHub", "Play Console"])
    await row(name).waitFor();
  assert.equal(await part.getByRole("button", { name: /service/ }).count(), 1);
  const [content, box] = await Promise.all([
    map.locator(".project-tabs").boundingBox(),
    part.boundingBox(),
  ]);
  assert(box.x >= content.x + content.width, "The column is at the right.");
  assert(await fits(map));
  await shot("column-dark");
  await tabs.getByText("Crashes").click();
  await map.getByText("WebView.onTouchEvent").waitFor();
  await shot("crashes-dark");

  // A pause shows since when, and the reports stay.
  await part.getByRole("button", { name: "Pause crashes" }).click();
  await row("Play Console").getByText("No crash is read.").waitFor();
  await map.getByText("WebView.onTouchEvent").waitFor();
  await map.getByText(/^The crashes of Browser are paused\./).waitFor();
  await part.getByRole("button", { name: "Pause code" }).click();
  await row("Code").getByText("Workflows, planned agents").waitFor();
  await shot("paused-dark");
  // Nothing of this project is merged meanwhile.
  await tabs.getByText("Pull requests").click();
  await button("Merge android #8426").click();
  await dialog
    .getByRole("alert")
    .getByText(/^Code is paused in this project\..*Nothing was merged\.$/)
    .waitFor();
  await shot("merge-paused-dark");
  await button("Cancel").click();
  await tabs.getByText("Crashes").click();
  await part.getByRole("button", { name: "Turn on code" }).click();
  await part.getByRole("button", { name: "Pause code" }).waitFor();

  // An agent starts on a crash from here too.
  await map.getByText("WebView.onTouchEvent").click();
  await button("Investigate with dstack").click();
  await dialog.getByText("Browser · Play Console").waitFor();
  await shot("investigate-dark");
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });

  // One line on a phone, above the tabs.
  await narrow();
  const line = part.getByRole("button", { name: "5 services, 1 paused" });
  await line.waitFor();
  assert.equal(await row("Asana").isVisible(), false);
  const [top, below] = await Promise.all([
    line.boundingBox(),
    map.locator(".project-tabs").boundingBox(),
  ]);
  assert(top.height >= 44 && top.y + top.height <= below.y);
  await shot("line-phone-dark");
  await line.focus();
  await page.keyboard.press("Enter");
  await row("Asana").waitFor();
  assert.equal(await line.getAttribute("aria-expanded"), "true");
  assert(await fits(map));
  await shot("open-phone-dark");
  await wide();
  await button("Light mode").click();
  await shot("column-light");

  // A project without crashes has no tab for them.
  await openProject("notes");
  await row("GitHub Issues").waitFor();
  assert.equal(await row("Play Console").count(), 0);
  assert.equal(await tabs.getByText("Crashes").count(), 0);
  await nav.getByRole("button", { name: "Crashes" }).click();
  await map.getByText("Browser", { exact: true }).first().waitFor();
  await shot("all-crashes-light");
});

// The form of a project that is in Ducky, with the keyboard too.
const form = proveDemo(async (demo) => {
  const { page, map, nav, dialog, button, shot, narrow, wide, fits, tabs } =
    demo;
  const { part, line, openForm } = servicesOf(demo);
  const save = button("Save");
  await openForm("Browser");
  await line("Agents").getByText("Paseo and Orca").waitFor();
  await line("Tasks").getByText("Browser", { exact: true }).waitFor();
  await line("Code")
    .getByText(/from the origin of the folder/)
    .waitFor();
  await line("Crashes").getByText("com.example.browser").waitFor();
  await shot("form-dark");

  // Its list has work, so another one is refused, and nothing changes.
  await button("Change tasks").click();
  await dialog.getByLabel("GitHub Issues").check();
  await save.click();
  await dialog
    .getByRole("alert")
    .getByText(/^The task list cannot change while.*Nothing was changed\.$/)
    .waitFor();
  await shot("refused-dark");
  await button("Cancel").click();

  // The app is checked before anything is saved.
  await openForm("notes");
  await line("Crashes").getByText("None").waitFor();
  async function reach(target) {
    for (let i = 0; i < 40 && !(await focused(target)); i++)
      await page.keyboard.press("Tab");
    assert(await focused(target));
  }
  await reach(button("Change crashes"));
  await page.keyboard.press("Enter");
  await reach(dialog.getByLabel("None"));
  await page.keyboard.press("ArrowDown");
  const app = dialog.getByLabel("ID of the app");
  await reach(app);
  await page.keyboard.type("notes");
  await dialog.getByText("This is not the ID of an app.").waitFor();
  assert(await save.isDisabled());
  await app.fill("com.example.private");
  await reach(save);
  await page.keyboard.press("Enter");
  await dialog.getByText("does not show this app to your account").waitFor();
  await narrow();
  assert(await fits(dialog));
  await shot("app-phone-dark");
  await wide();
  await app.fill("com.example.notes");
  await button("Change agents").click();
  await dialog.getByLabel(/^Orca/).check();
  await dialog.getByText("Ducky adds the folder to Orca.").waitFor();
  await dialog.getByLabel(/^Paseo/).uncheck();
  await dialog.getByText(/^Agents at work in Paseo stay/).waitFor();
  await shot("changed-dark");
  await save.click();
  await dialog.waitFor({ state: "hidden" });
  await map.getByText("notes", { exact: true }).click();
  await part.getByText("Orca").waitFor();
  assert.equal(await part.getByText("Paseo", { exact: true }).count(), 0);
  await tabs.getByText("Crashes").waitFor();

  // Without an app in any project, the menu has no crash.
  for (const name of ["Browser", "notes"]) {
    await openForm(name);
    await button("Change crashes").click();
    await dialog.getByLabel("None").check();
    await save.click();
    await dialog.waitFor({ state: "hidden" });
  }
  assert.equal(await nav.getByRole("button", { name: "Crashes" }).count(), 0);
  assert.equal(
    await page.locator(".sources").getByText("Play Console").count(),
    0,
  );
});

// A service that fails is on the projects that use it, and nowhere else.
const problem = prove(async (tools) => {
  const { page, base, map, button, shot, narrow, fits } = tools;
  const { part, openProject } = servicesOf(tools);
  const { synthetic, scoped } = await answerProject(page);
  const [first] = synthetic.projects;
  const failure = "GitHub does not show this repository to your account.";
  const status = (role, id, more) => ({ role, id, ...more });
  const used = (code) => [
    status("agents", "paseo"),
    status("tasks", "githubIssues"),
    status("code", "github", code),
  ];
  const other = withServices({
    ...first,
    ...{ id: "other", name: "Other", repository: "example/other" },
  });
  synthetic.errors = { github: failure };
  synthetic.projects = [
    { ...first, uses: used({ problem: failure }) },
    { ...other, uses: used({}) },
  ];
  scoped.projects = [first];
  scoped.errors = {};
  await page.goto(base);
  const sources = page.locator(".sources");
  const github = sources.locator(".status.failed");
  await github.getByText(first.name).waitFor();
  assert.equal(await github.count(), 1);
  assert.equal(await sources.getByText("Other").count(), 0);
  assert.equal(await sources.getByText("Orca").count(), 0);
  await map.getByText("Source notices").waitFor();
  await openProject(first.name);
  await part.getByText(failure).waitFor();
  await shot("problem-dark");
  await narrow();
  await part.getByRole("button", { name: "3 services, 1 problem" }).waitFor();
  assert(await fits(map));
  await shot("problem-phone-dark");
  await tools.wide();
  await openProject("Other");
  await part.getByText("GitHub", { exact: true }).waitFor();
  assert.equal(await map.getByText(failure).count(), 0);
  assert.equal(await map.getByText("Source notices").count(), 0);
  await button("Projects").click();
});

// The tasks of a project whose workspace is gone keep their app, and the search of Asana
// says why it fails.
const relink = prove(async (tools) => {
  const { page, base, dialog, button, shot } = tools;
  const line = (name) => dialog.getByRole("group", { name, exact: true });
  const root = "/work/app";
  const sent = [];
  let works = false;
  const reason = "Asana does not accept the sign-in of this Mac.";
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const answer = (json, status = 200) => route.fulfill({ json, status });
    if (request.method() === "POST") {
      sent.push(request.postDataJSON());
      return answer({ error: "Proof" }, 409);
    }
    if (pathname === "/api/asana-projects")
      return works
        ? answer({ projects: [{ id: "7", name: "App", asanaKind: "project" }] })
        : answer({ error: reason }, 502);
    if (pathname === "/api/folders")
      return answer({
        ...{ id: "/work", name: "~/work" },
        folders: [{ id: root, name: "app", git: true, added: true }],
      });
    if (pathname === "/api/folder")
      return answer({
        ...{ id: root, name: "app", repository: "example/app", added: true },
        tools: ["paseo", "orca"].map((id) => ({ id, known: true })),
        workspaces: [{ id: root, name: "Main" }],
        links: [
          {
            ...{ name: "App", workspaceId: "/work/gone", workspaceName: "Old" },
            tasks: { tracker: "asana", kind: "project", id: "7" },
            ...{ gone: true, app: "com.example.app" },
          },
        ],
      });
    return answer({
      ...{ agents: [], prs: [], issues: [], tasks: [], projects: [] },
      ...{ sources: [], errors: {}, csrf: "proof" },
    });
  });
  await page.goto(base);
  await button("Add project").click();
  await dialog.getByRole("button", { name: /^app Git repository/ }).click();
  await dialog.getByLabel("Asana", { exact: true }).check();
  await dialog.getByRole("alert").getByText(reason).waitFor();
  await shot("asana-problem-dark");
  works = true;
  await button("Retry").click();
  await dialog.getByRole("button", { name: /^App Project/ }).click();
  await line("Crashes").getByText("com.example.app").waitFor();
  await shot("relink-dark");
  await button("Add").click();
  await dialog.getByText("Proof").waitFor();
  assert.equal(sent[0].app, "com.example.app");
  // The owner can still choose no app.
  await button("Change crashes").click();
  await line("Crashes").getByLabel("None").check();
  await button("Add").click();
  await page.waitForTimeout(300);
  assert.equal(sent[1].app, undefined);
});

await Promise.all([column, form, problem, relink]);
