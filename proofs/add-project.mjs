import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";

// A project follows a project of Asana or the issues of a repository.
const demo = proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, wide, narrow, fits } = demo;
  const { tabs, board, feedback, addProject } = demo;
  await button("Projects").click();
  await map.getByText("Projects come from Paseo and Orca").waitFor();
  await addProject("Asana");
  await dialog.getByRole("searchbox").fill("Autofill");
  await dialog.getByText("Autofill", { exact: true }).click();
  await dialog.getByLabel("Use existing workspace").check();
  await dialog.getByLabel("Workspace", { exact: true }).selectOption("ws-1");
  await shot("existing");
  await button("Add to Ducky").click();
  await map.getByText("Smooth tab gestures").first().waitFor();
  await tabs.getByText("Attention").click();
  await board.getByText("Smooth tab gestures").waitFor();
  await board.getByText("#8430").waitFor();
  await feedback("Improve autofill on multi-step forms", "8430");
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  assert.doesNotMatch(await board.innerText(), /Review tab restoration|#8431/);
  await button("Projects").click();
  await addProject("Asana");
  await dialog.getByText("Performance", { exact: true }).click();
  await dialog.getByLabel("Create worktree").check();
  await dialog.getByLabel("Workspace name").fill("Startup research");
  await dialog.getByText("Creates a Git worktree").waitFor();
  await button("Add to Ducky").click();
  await map.getByText("Startup research", { exact: true }).waitFor();
  await map.getByText("Investigate slow startup on Android 14").waitFor();
  assert.equal(await map.getByText("Profile cold starts").count(), 0);

  // The issues of a repository can be linked once.
  await page.reload();
  await button("Projects").click();
  await addProject("GitHub Issues");
  await dialog.getByText(/Issues of example\/android/).waitFor();
  assert.equal(await dialog.getByRole("searchbox").count(), 0);
  assert(await dialog.getByLabel("Use main checkout").isChecked());
  const project = dialog.getByLabel("Project", { exact: true });
  await project.selectOption("notes");
  await dialog.getByText(/already linked/).waitFor();
  assert(await button("Add to Ducky").isDisabled());

  // Its other tool can still get it, and the link stays.
  await dialog.getByLabel(/^Orca/).check();
  await dialog.getByText("Adds notes to Orca.").waitFor();
  await dialog.getByText("Keeps its link with the workspace Main.").waitFor();
  assert.equal(await dialog.getByText(/already linked/).count(), 0);
  await button("Add to Ducky").click();
  await dialog.waitFor({ state: "hidden" });
  await button("Projects").click();
  await button("Add project").click();
  await project.selectOption("notes");
  await dialog.getByText(/already linked/).waitFor();
  assert(await dialog.getByLabel(/^Orca/).isDisabled());

  await dialog.getByLabel("Asana", { exact: true }).check();
  await dialog.getByText("Settings", { exact: true }).click();
  await dialog.getByLabel("Create worktree").check();
  await dialog.getByLabel("Workspace name").fill("-cleanup");
  await dialog.getByText("does not start with a hyphen").waitFor();
  assert(await button("Add to Ducky").isDisabled());

  // A disabled project is enabled by the same form.
  await project.selectOption("tools");
  await dialog.getByText("Enables the project in Ducky.").waitFor();
  assert(await dialog.getByLabel(/^Orca/).isDisabled());
  assert(!(await dialog.getByLabel(/^Paseo/).isChecked()));
  await shot("disabled");
  await button("Add to Ducky").click();
  await map.getByText("No tasks to display.").waitFor();

  // Its main checkout is taken now, also when the form opens again at once.
  await button("Projects").click();
  await button("Add project").click();
  await project.selectOption("tools");
  await dialog.getByLabel("Asana", { exact: true }).check();
  await dialog.getByText("Settings", { exact: true }).click();
  assert(await dialog.getByLabel("Create worktree").isChecked());
  assert.equal(await dialog.getByLabel("Use main checkout").count(), 0);
  await dialog.getByText("Creates a Git worktree").waitFor();
  await page.keyboard.press("Escape");

  // A folder that no tool knows.
  await button("Projects").click();
  await button("Add project").click();
  await project.selectOption({ label: "Another folder on this Mac" });
  await dialog.getByText("weather", { exact: true }).waitFor();
  await shot("folders");
  await dialog.getByText("scratch", { exact: true }).click();
  await dialog.getByText("This repository has no GitHub origin.").waitFor();
  assert.equal(await button("Add to Ducky").count(), 0);
  await shot("refused");
  await dialog.getByLabel("Folder").fill("gard");
  assert.equal(await dialog.getByText("weather", { exact: true }).count(), 0);
  await dialog.getByLabel("Folder").fill("~/projects/garden");
  await dialog.getByLabel(/^Paseo/).waitFor();
  assert(await dialog.getByLabel(/^Paseo/).isChecked());
  await dialog.getByText("opens it as a workspace in Paseo").waitFor();
  await dialog.getByLabel(/^Paseo/).uncheck();
  await dialog.getByText("Choose Paseo, Orca or both.").waitFor();
  assert(await button("Add to Ducky").isDisabled());
  await dialog.getByLabel(/^Paseo/).check();
  await dialog.getByLabel(/^Orca/).check();
  await dialog
    .getByText("Adds /Users/sample/projects/garden to Paseo and Orca.")
    .waitFor();
  await dialog.getByText("It starts no agent").scrollIntoViewIfNeeded();
  await shot("new-dark");
  await narrow();
  assert(await fits(dialog));
  await shot("new-mobile");
  await wide();
  await button("Add to Ducky").click();
  await map.getByText("No tasks to display.").waitFor();
  await button("Projects").click();
  await map.getByText("example/garden").waitFor();
  await button("Light mode").click();
  await shot("list-light");
  await button("Add project").click();
  await dialog.getByText("What Ducky will do").waitFor();
  await shot("form-light");
});

const root = "/work/fresh";

// What a tool that fails, an empty list and a paired device change in the form.
const live = prove(async ({ page, base, map, dialog, button, shot }) => {
  const sent = [];
  const known = [];
  let sources = [];
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const answer = (json, status = 200) => route.fulfill({ json, status });
    if (request.method() === "POST") {
      sent.push(request.postDataJSON());
      known.push("paseo");
      return answer(
        { error: "Orca did not add this folder. Paseo has it." },
        502,
      );
    }
    if (url.pathname === "/api/folders")
      return answer({ folders: [{ id: root, name: "fresh" }] });
    if (url.pathname === "/api/folder")
      return answer({
        ...{ id: root, name: "fresh", repository: "example/fresh" },
        enabled: false,
        tools: ["paseo", "orca"].map((id) => ({
          id,
          known: known.includes(id),
        })),
        ...{ workspaces: [], links: [] },
      });
    return answer({
      ...{ agents: [], prs: [], issues: [], tasks: [], projects: [] },
      ...{ sources, errors: {}, csrf: "proof" },
    });
  });
  await page.goto(base + "/#projects");
  await button("Add project").click();
  await dialog.getByText("fresh", { exact: true }).click();
  await dialog.getByLabel(/^Orca/).check();
  await dialog.getByLabel("GitHub Issues").check();
  await dialog.getByLabel("Create worktree").check();
  await dialog.getByLabel("Workspace name").fill("My place");
  await button("Add to Ducky").click();
  await dialog.getByText("Orca did not add this folder.").waitFor();
  // The choices stay, and only the missing tool is left.
  await dialog.getByText(`Adds ${root} to Orca.`).waitFor();
  assert.equal(
    await dialog.getByLabel("Workspace name").inputValue(),
    "My place",
  );
  assert(await dialog.getByLabel(/^Paseo/).isDisabled());
  await dialog.getByText("Orca did not add").scrollIntoViewIfNeeded();
  await shot("partial");
  await button("Try again").click();
  await dialog.getByText("Orca did not add this folder.").waitFor();
  assert.deepEqual(
    sent.map((r) => r.orchestrators),
    [["paseo", "orca"], ["orca"]],
  );

  // The page of a paired device has another host name.
  sources = [
    {
      ...{ id: root, name: "fresh", enabled: false, canStart: false },
      ...{ orchestrators: ["paseo"], workspaceCount: 0, workspaces: [] },
    },
  ];
  const device = base.replace("127.0.0.1", "localhost");
  // Ducky refuses this name, so the files of the page come from the usual one.
  await page.route(
    (url) => url.origin === device && !url.pathname.startsWith("/api/"),
    async (route) => {
      const { pathname } = new URL(route.request().url());
      const response = await route.fetch({ url: base + pathname, headers: {} });
      return route.fulfill({ response });
    },
  );
  await page.goto(device + "/#projects");
  await map.getByText("0 projects enabled").waitFor();
  await button("Add project").click();
  await dialog.getByText("you can choose only a project").waitFor();
  const other = dialog.getByRole("option", { name: /^Another folder/ });
  assert(await other.isDisabled());
  await dialog.getByText("Enables the project in Ducky.").waitFor();
  await shot("paired-device");
});

await Promise.all([demo, live]);
