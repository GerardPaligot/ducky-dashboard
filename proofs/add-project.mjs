import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { pairedDevice } from "./lib/page.mjs";

const focused = (target) =>
  target.evaluate((el) => el === document.activeElement);

// The folders of the Mac, and what each kind of folder answers.
const folders = proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, wide, narrow, fits } = demo;
  const { pickFolder } = demo;
  const place = (name) => dialog.locator(".place b").getByText(name);
  const row = (name) => dialog.getByRole("button", { name, exact: true });
  const field = dialog.getByLabel("Folder", { exact: true });
  const add = button("Add");
  await button("Projects").click();
  await button("Add project").click();
  // It starts where most projects are, and says which ones are in Ducky.
  await place("~/projects").waitFor();
  await row("android Git repository In Ducky").waitFor();
  await row("tools Git repository").waitFor();
  assert.equal(await dialog.getByText(/Paseo|Orca/).count(), 0);
  await page.evaluate(() => document.fonts.ready);
  await shot("folders-dark");
  // The search does not take the place of the form.
  await page.keyboard.press("Control+k");
  await place("~/projects").waitFor();

  // The filter is only for the folders on screen.
  await field.fill("GARD");
  await row("garden Git repository").waitFor();
  assert.equal(await dialog.locator(".folder").count(), 2);
  await field.fill("nothing");
  await dialog.getByText("No folder here has this name.").waitFor();
  await field.fill("arch");
  await row("archive").click();
  await place("~/projects/archive").waitFor();
  assert.equal(await field.inputValue(), "");
  assert(await focused(dialog.locator(".place b")));
  await row("empty").click();
  await dialog.getByText("There is no other folder in this one.").waitFor();

  // Up, to the home folder at most.
  await button("Up").click();
  await button("Up").click();
  await place("~/projects").waitFor();
  await button("Up").click();
  await place("Home folder").waitFor();
  assert.equal(await button("Up").count(), 0);

  // A folder that macOS protects says so, and the others still work.
  await row("Documents").click();
  const closed = dialog.getByRole("alert").getByText(/^Your Mac does not let/);
  await closed.waitFor();
  await place("Home folder").waitFor();
  await shot("protected");
  await row("projects").click();
  await place("~/projects").waitFor();
  assert.equal(await closed.count(), 0);

  // A refused folder changes nothing.
  await row("archive").click();
  await place("~/projects/archive").waitFor();
  await button("Use this folder").click();
  await dialog.getByText("This folder is not in a Git repository.").waitFor();
  await row("weather Git repository").waitFor();
  assert.equal(await add.count(), 0);
  await shot("refused");
  await button("Up").click();
  await place("~/projects").waitFor();
  assert.equal(await dialog.getByRole("alert").count(), 0);

  // Inside a repository, and in a worktree, Ducky takes the main checkout.
  const garden = "/Users/sample/projects/garden";
  await button("Open garden").click();
  await row("plots").click();
  await place("~/projects/garden/plots").waitFor();
  await button("Use this folder").click();
  await dialog.getByText(/is inside this repository/).waitFor();
  await dialog.getByText(garden, { exact: true }).waitFor();
  await button("Change repository").click();
  // The list is where it was.
  await place("~/projects/garden/plots").waitFor();
  await button("Up").click();
  await button("Up").click();
  await pickFolder("garden-paths");
  await dialog.getByText(/is a worktree of this repository/).waitFor();
  await dialog.getByText(garden, { exact: true }).waitFor();
  await shot("worktree");
  await button("Change repository").click();

  // The Mac also takes a path.
  await field.fill("~/projects/missing");
  await field.press("Enter");
  await dialog.getByText("This folder does not exist").waitFor();
  assert.equal(await button("Use this folder").count(), 0);
  await shot("path");
  await field.fill("~/projects/garden/");
  await button("Use this path").click();
  await dialog.getByText("example/garden", { exact: true }).waitFor();
  await button("Change repository").click();

  await narrow();
  await place("~/projects").waitFor();
  assert(await fits(dialog));
  for (const target of await dialog.locator(".folder button").all()) {
    const { width, height } = await target.boundingBox();
    assert(width >= 42 && height >= 42);
  }
  await shot("folders-phone-dark");
  await button("Cancel").click();
  await button("Light mode").click();
  await button("Add project").click();
  await place("~/projects").waitFor();
  await shot("folders-phone-light");
  await wide();
  await shot("folders-light");
  await button("Close").click();
  assert.equal(await map.getByText("example/garden").count(), 0);
});

// What the form does with a folder that Ducky accepts.
const projects = proveDemo(async (demo) => {
  const { page, map, nav, dialog, button, shot, wide, narrow, fits } = demo;
  const { tabs, board, feedback, addProject, pickFolder, remove } = demo;
  const line = (name) => dialog.getByRole("group", { name, exact: true });
  const add = button("Add");
  const project = (name) =>
    map
      .locator(".project-card")
      .filter({ has: page.getByText(name, { exact: true }) });
  const count = nav.getByRole("button", { name: "Projects" }).locator("code");
  await button("Projects").click();
  await button("Add project").click();
  await pickFolder("android");
  // The other projects of this owner use Asana and GitHub Issues as often.
  assert(await dialog.getByLabel("GitHub Issues").isChecked());
  await dialog.getByLabel("Asana", { exact: true }).check();
  // What is linked is on screen, and the same tasks cannot be linked twice.
  await line("Tasks").getByText("Asana project · Linked in").waitFor();
  assert(await add.isDisabled());
  await dialog.getByRole("searchbox").fill("Browser");
  await dialog.getByRole("button", { name: /^Browser/ }).click();
  await dialog.getByText("already linked in this project").waitFor();
  assert(await add.isDisabled());
  await button("Change tasks").click();
  await dialog.getByRole("searchbox").fill("Autofill");
  await dialog.getByRole("button", { name: /^Autofill/ }).click();
  assert(await focused(button("Change tasks")));
  await button("Change workspace").click();
  await dialog.getByLabel("Use existing workspace").check();
  await dialog
    .getByLabel("Existing workspace", { exact: true })
    .selectOption("ws-1");
  await shot("existing");
  await add.click();
  await tabs.getByText("Tasks").click();
  await map.getByText("Smooth tab gestures").first().waitFor();
  await map.getByRole("button", { name: /^Board/ }).click();
  await board.getByText("Smooth tab gestures").waitFor();
  await board.getByText("#8430").waitFor();
  await feedback("Improve autofill on multi-step forms", "8430");
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  assert.doesNotMatch(
    await board.innerText(),
    /Fix native input focus… · Reviewer|#8431/,
  );
  await button("Projects").click();
  await addProject("Asana");
  await dialog.getByText("Performance", { exact: true }).click();
  await button("Change workspace").click();
  await dialog.getByLabel("Create worktree").check();
  await dialog.getByLabel("Workspace name").fill("Startup research");
  await dialog.getByText("Ducky creates it from origin/HEAD").waitFor();
  await add.click();
  await map.getByText("Startup research", { exact: true }).waitFor();
  await tabs.getByText("Tasks").click();
  await map.getByText("Investigate slow startup on Android 14").waitFor();
  assert.equal(await map.getByText("Profile cold starts").count(), 0);

  // The issues of a repository can be linked once.
  await page.reload();
  await button("Projects").click();
  await addProject("GitHub Issues");
  assert.equal(await dialog.getByRole("searchbox").count(), 0);
  await line("Workspace").getByText("Main checkout").waitFor();
  assert.equal(await dialog.getByLabel("Use main checkout").count(), 0);
  await button("Change repository").click();
  await pickFolder("notes");
  assert(await dialog.getByLabel("Asana", { exact: true }).isChecked());
  await dialog.getByLabel("GitHub Issues").check();
  await dialog.getByText("Issues of this project are already").waitFor();
  assert(await add.isDisabled());

  // Its other tool can still get it, and the link stays.
  await dialog.getByLabel("No other tasks").check();
  assert(await add.isDisabled());
  await button("Change agents").click();
  assert(await dialog.getByLabel(/^Paseo/).isDisabled());
  await dialog.getByLabel(/^Orca/).check();
  await dialog.getByText("Ducky adds the folder to Orca.").waitFor();
  await add.click();
  await dialog.waitFor({ state: "hidden" });
  await project("notes").getByText("GitHub").waitFor();
  await button("Add project").click();
  await pickFolder("notes");
  await line("Agents").getByText("Paseo and Orca").waitFor();
  await dialog.getByText("Settings", { exact: true }).click();
  await button("Change workspace").click();
  await dialog.getByLabel("Create worktree").check();
  await dialog.getByLabel("Workspace name").fill("-cleanup");
  await dialog.getByText("does not start with a hyphen").waitFor();
  assert(await add.isDisabled());

  // A folder that a tool knows joins no other tool. GitHub Issues ask nothing more.
  await button("Change repository").click();
  await pickFolder("tools");
  await line("Agents").getByText("Already has this folder.").waitFor();
  assert.equal(await dialog.getByText(/Ducky adds the folder/).count(), 0);
  await line("Tasks").getByText("GitHub Issues").waitFor();
  assert.equal(await dialog.locator("input").count(), 0);
  await dialog.getByText("It starts no agent and changes no file").waitFor();
  await shot("summary-dark");
  await add.click();
  await tabs.getByText("Tasks").click();
  await map.getByText("No tasks to display.").waitFor();
  await page.getByText("Demo · Project linked").waitFor();

  // Its main checkout is taken now, so other tasks need another place.
  await button("Projects").click();
  await project("tools").waitFor();
  assert.equal(await count.innerText(), "11");
  await button("Add project").click();
  await pickFolder("tools");
  await dialog.getByText("Settings", { exact: true }).click();
  assert(await dialog.getByLabel("Create worktree").isChecked());
  assert.equal(await dialog.getByLabel("Use main checkout").count(), 0);
  await dialog.getByText("The main checkout has other tasks.").waitFor();
  await shot("taken");
  await page.keyboard.press("Escape");

  // A folder that no tool knows, without tasks for now.
  await button("Add project").click();
  await pickFolder("garden");
  await dialog.getByText("Ducky adds the folder to Paseo.").waitFor();
  await dialog.getByText("Ducky opens it as a workspace in Paseo").waitFor();
  await button("Change agents").click();
  await dialog.getByLabel(/^Paseo/).uncheck();
  await dialog.getByText("Choose Paseo, Orca or both.").waitFor();
  assert(await add.isDisabled());
  await dialog.getByLabel(/^Paseo/).check();
  await dialog.getByLabel(/^Orca/).check();
  await dialog.getByText("Ducky adds the folder to Paseo and Orca.").waitFor();
  await button("Change tasks").click();
  await dialog.getByLabel("Choose later").check();
  assert.equal(await line("Workspace").count(), 0);
  await narrow();
  assert(await fits(dialog));
  await shot("changes-phone");
  await wide();
  await add.click();
  await dialog.waitFor({ state: "hidden" });
  const garden = project("garden");
  await garden.getByText("Choose tasks").waitFor();
  await shot("list-dark");
  await button("Light mode").click();
  await shot("list-light");
  await narrow();
  assert(await fits(map));
  await garden.scrollIntoViewIfNeeded();
  await shot("list-phone-light");
  await button("Dark mode").click();
  await shot("list-phone-dark");
  await wide();
  await button("Light mode").click();

  // Its tasks come later, and the form starts at the summary.
  await garden.getByText("Choose tasks").click();
  await dialog.getByText("example/garden", { exact: true }).waitFor();
  assert(await dialog.getByLabel("GitHub Issues").isChecked());
  await shot("summary-light");
  await narrow();
  assert(await fits(dialog));
  await shot("summary-phone-light");
  await wide();
  await add.click();
  await tabs.getByText("Tasks").click();
  await map.getByText("No tasks to display.").waitFor();

  // A project leaves Ducky, and comes back with everything that it had.
  await page.reload();
  await button("Projects").click();
  const recipes = project("recipes");
  await remove("recipes");
  await dialog.getByText("Its running agents continue").waitFor();
  await dialog.getByText("workflows do not start any more").waitFor();
  await dialog.getByText("The folder, Paseo, Orca and GitHub do not").waitFor();
  await shot("remove-light");
  await button("Cancel").click();
  await remove("recipes");
  await button("Confirm removal").click();
  await recipes.waitFor({ state: "detached" });
  assert.equal(await count.innerText(), "9");
  await page.goto(page.url().replace(/#.*/, "#projects/recipes"));
  await map.getByText("It is not in Ducky any more.").waitFor();
  await shot("removed");
  await button("Add project").click();
  await line("Tasks").getByText("Comes back when you add").waitFor();
  await line("Tasks").getByText("No other tasks").waitFor();
  await shot("returning");
  await add.click();
  await recipes.getByText("recipes", { exact: true }).click();
  await tabs.getByText("Team").click();
  await map.getByText("Untangler").first().waitFor();
});

const keysOf = ({ page, button }) => {
  async function reach(target) {
    for (let i = 0; i < 40 && !(await focused(target)); i++)
      await page.keyboard.press("Tab");
    assert(await focused(target));
  }
  const press = async (name) => {
    await reach(button(name));
    await page.keyboard.press("Enter");
  };
  return { reach, press };
};

// From the first folder to the project without a mouse.
const keyboard = proveDemo(async (demo) => {
  const { page, map, dialog, button } = demo;
  const { reach, press } = keysOf(demo);
  await button("Projects").click();
  await press("Add project");
  await dialog.getByText("~/projects", { exact: true }).waitFor();
  await press("archive");
  await dialog.getByText("~/projects/archive", { exact: true }).waitFor();
  await press("weather Git repository");
  await dialog.getByText("example/weather", { exact: true }).waitFor();
  await press("Change tasks");
  await reach(dialog.getByLabel("GitHub Issues"));
  await page.keyboard.press("ArrowRight");
  await reach(dialog.getByRole("button", { name: /^Settings/ }));
  await page.keyboard.press("Enter");
  await press("Add");
  await map.getByRole("heading", { level: 1, name: "Settings" }).waitFor();
});

// The same for a folder without an origin, on a computer and on a phone.
const keyboardAlone = proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, narrow, fits } = demo;
  const { reach, press } = keysOf(demo);
  const line = (name) => dialog.getByRole("group", { name, exact: true });
  for (const [size, theme, folder] of [
    ["computer", "dark", "scratch"],
    ["phone", "light", "telescope"],
  ]) {
    if (size === "phone") {
      await button("Light mode").click();
      await narrow();
    }
    await button("Projects").click();
    await press("Add project");
    await dialog.getByText("~/projects", { exact: true }).waitFor();
    await reach(dialog.getByLabel("Folder", { exact: true }));
    await page.keyboard.type(folder);
    await press(folder + " Git repository");
    await line("Folder").getByText(folder, { exact: true }).waitFor();
    await press("Change agents");
    await reach(line("Agents").getByLabel("None"));
    await page.keyboard.press("Space");
    await line("Agents").getByText("Nothing starts an agent.").waitFor();
    await reach(line("Agents").getByLabel(/^Paseo/));
    await page.keyboard.press("Space");
    await line("Agents").getByText("Ducky adds the folder to Paseo.").waitFor();
    await press("Change tasks");
    await reach(line("Tasks").getByLabel("None"));
    await page.keyboard.press("ArrowRight");
    assert(await focused(dialog.getByLabel("Choose later")));
    await page.keyboard.press("ArrowLeft");
    await line("Tasks").getByText("You write the title").waitFor();
    assert(await fits(dialog));
    await shot(`keyboard-${size}-${theme}`);
    await press("Add");
    await map.getByRole("heading", { level: 1, name: folder }).waitFor();
    assert(await fits(map));
    await shot(`added-${size}-${theme}`);
  }
});

// Projects without some of their services.
const alone = proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, wide, narrow, fits } = demo;
  const { pickFolder, remove } = demo;
  const line = (name) => dialog.getByRole("group", { name, exact: true });
  const services = map.getByRole("region", { name: "Services" });
  const add = button("Add");
  // Nothing on the page shows how Ducky names a folder without a repository.
  const hidesName = async (area) =>
    assert.doesNotMatch(await area.innerText(), /folder:/);
  const open = async (name) => {
    await button("Projects").click();
    await button("Add project").click();
    await pickFolder(name);
  };
  await open("telescope");
  await line("Folder").getByText("telescope", { exact: true }).waitFor();
  await line("Tasks").getByText("You write the title and the text").waitFor();
  await line("Code")
    .getByText("This folder has no origin, or its origin is not on GitHub.")
    .waitFor();
  assert.equal(await button("Change code").count(), 0);
  // Its bots post nothing, so nobody has to say whose repository it is.
  await line("Bots").getByText("Follow My team", { exact: true }).waitFor();
  await line("Bots").getByText("its bots write only in Ducky").waitFor();
  await hidesName(dialog);
  await shot("no-origin-dark");
  // The list of a repository needs the code there.
  await button("Change tasks").click();
  assert.equal(await dialog.getByLabel("GitHub Issues").count(), 0);
  await dialog.getByLabel("Asana", { exact: true }).waitFor();
  await button("Change workspace").click();
  await dialog.getByLabel("Create worktree").check();
  await dialog.getByText("from the default branch of this folder").waitFor();
  assert.equal(
    await dialog.getByLabel("Workspace name").inputValue(),
    "telescope",
  );
  // Without an agent tool, only the main checkout is left.
  await button("Change agents").click();
  await line("Agents").getByLabel("None").check();
  assert(await focused(line("Agents").getByLabel("None")));
  await line("Agents")
    .getByText("Nothing starts an agent. You can still read the crashes.")
    .waitFor();
  await line("Workspace").getByText("Main checkout").waitFor();
  assert.equal(await button("Change workspace").count(), 0);
  assert.equal(await dialog.getByLabel("Create worktree").count(), 0);
  assert.equal(await line("Bots").count(), 0);
  assert.equal(await dialog.getByText(/Ducky opens it as/).count(), 0);
  // A folder without tasks still needs a tool.
  await dialog.getByLabel("Choose later").check();
  await line("Agents").getByText("Choose the tasks of the project").waitFor();
  assert(await line("Agents").getByLabel("None").isDisabled());
  assert(await add.isDisabled());
  await line("Tasks").getByLabel("None").check();
  await shot("no-services-dark");
  await narrow();
  assert(await fits(dialog));
  await shot("no-services-phone-dark");
  await wide();
  await add.click();
  await dialog.waitFor({ state: "hidden" });
  // No bot can start, so it does not follow My team.
  await page.getByText("Demo · Project linked", { exact: true }).waitFor();
  await services.getByText("Nothing starts an agent.").waitFor();
  await services.getByText("there is no work to write").waitFor();
  await services.getByText("without a pull request or CI").waitFor();
  assert.equal(await services.locator(".status:visible").count(), 0);
  await shot("no-services-project-dark");

  // It leaves Ducky, and comes back without a tool.
  await button("Projects").click();
  await remove("telescope");
  await button("Confirm removal").click();
  await dialog.waitFor({ state: "hidden" });
  await open("telescope");
  await line("Tasks").getByText("Comes back when you add").waitFor();
  await line("Agents").getByText("None", { exact: true }).waitFor();
  await add.click();
  await dialog.waitFor({ state: "hidden" });

  // Its main checkout is taken, so more tasks need a tool.
  await open("telescope");
  await button("Change agents").click();
  await dialog.getByLabel(/^Paseo/).check();
  await button("Change tasks").click();
  await dialog.getByLabel("Asana", { exact: true }).check();
  await dialog.getByRole("button", { name: /^Settings/ }).click();
  assert(await dialog.getByLabel("Create worktree").isChecked());
  await line("Agents").getByLabel("None").check();
  await dialog.getByText("The main checkout has other tasks, and").waitFor();
  assert(await add.isDisabled());
  await button("Cancel").click();

  // The owner can leave out a service that the folder has, and its issues go with it.
  await button("Light mode").click();
  await open("garden");
  await button("Change tasks").click();
  assert(await dialog.getByLabel("GitHub Issues").isChecked());
  await button("Change code").click();
  await line("Code").getByLabel("None").check();
  const lost = line("Tasks").getByText("The tasks in GitHub Issues need");
  await lost.waitFor();
  assert.equal(await dialog.getByLabel("GitHub Issues").count(), 0);
  await shot("without-code-light");
  // Without a project, there is no choice of code to keep.
  await dialog.getByLabel("Choose later").check();
  await line("Code").getByText("example/garden, from the origin").waitFor();
  assert.equal(await button("Change code").count(), 0);
  await dialog.getByLabel("GitHub Issues").check();
  await line("Code").getByLabel("None").check();
  await lost.waitFor();
  await line("Code").getByLabel("GitHub").check();
  await lost.waitFor({ state: "detached" });
  assert(await dialog.getByLabel("GitHub Issues").isChecked());
  await line("Code").getByLabel("None").check();
  await narrow();
  assert(await fits(dialog));
  await shot("without-code-phone-light");
  await wide();
  await add.click();
  await dialog.waitFor({ state: "hidden" });
  await services.getByText("You write each piece of work").waitFor();
  // Code is one choice for the folder.
  await open("garden");
  await dialog.getByLabel("Asana", { exact: true }).check();
  await line("Code").getByText("the same for every project").waitFor();
  assert.equal(await button("Change code").count(), 0);
  await page.keyboard.press("Escape");
});

const root = "/work/fresh";

// What a tool that fails, a list that fails and a paired device change in the form.
const live = prove(async (tools) => {
  const { page, base, map, dialog, button, shot, narrow, fits } = tools;
  const sent = [];
  const asked = [];
  const known = [];
  let sources = [];
  let listed = true;
  let name = "fresh";
  let absent = [];
  // What the folder answers when it has no origin.
  let bare = {};
  let held;
  let reading;
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const answer = (json, status = 200) => route.fulfill({ json, status });
    if (request.method() === "POST") {
      sent.push(request.postDataJSON());
      known.push("paseo");
      await held?.promise;
      return answer(
        { error: "Orca did not add this folder. Paseo has it." },
        502,
      );
    }
    if (url.pathname === "/api/folders") {
      if (!listed) return route.abort();
      await reading?.promise;
      asked.push(url.searchParams.get("path"));
      if (asked.at(-1) === "/work/plain")
        return answer({ error: "Ducky cannot open this folder." }, 400);
      return answer({
        ...{ id: "/work", name: "~/work/" + name, parent: "/" },
        folders: [
          { id: root, name, git: true, added: true },
          {
            id: "/work/plain",
            name: name + "-plain",
            git: false,
            added: false,
          },
        ],
      });
    }
    if (url.pathname === "/api/folder")
      return answer({
        ...{ id: root, name, repository: "example/" + name },
        added: false,
        tools: ["paseo", "orca"].map((id) => ({
          id,
          known: known.includes(id),
          problem: absent.includes(id) ? "It is not installed." : undefined,
        })),
        ...{ workspaces: [], links: [] },
        ...bare,
      });
    return answer({
      ...{ agents: [], prs: [], issues: [], tasks: [], projects: [] },
      ...{ sources, errors: {}, csrf: "proof" },
    });
  });
  const fresh = dialog.getByRole("button", { name: /^fresh Git repository/ });
  // Ducky checks the folder again when the owner comes back to the page.
  const again = () =>
    page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));

  // Without a project, the overview leads to the form.
  await page.goto(base);
  await map.getByRole("button", { name: /^Add project Choose/ }).click();
  await fresh.waitFor();
  await page.keyboard.press("Escape");
  await button("Add project").click();
  await fresh.waitFor();
  await page.keyboard.press("Escape");
  await button("Projects").click();
  await map.getByText("There is no project in Ducky.").waitFor();
  await shot("empty");
  listed = false;
  await page.reload();
  await button("Add project").click();
  await dialog.getByText("Ducky could not list the folders.").waitFor();
  listed = true;
  await button("Try again").click();
  await fresh.click();
  // Ducky chooses the first folder.
  assert.deepEqual([...new Set(asked)], [null]);

  await button("Change agents").click();
  await dialog.getByLabel(/^Orca/).check();
  await button("Change workspace").click();
  await dialog.getByLabel("Create worktree").check();
  await dialog.getByLabel("Workspace name").fill("My place");
  held = Promise.withResolvers();
  await button("Add").click();
  // The form stays while Ducky works.
  await button("Adding…").waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  assert(await button("Adding…").isDisabled());
  held.resolve();
  await dialog.getByText("Orca did not add this folder.").waitFor();
  // The choices stay, and only the missing tool gets the folder.
  await dialog.getByText("Ducky adds the folder to Orca.").waitFor();
  assert.equal(
    await dialog.getByLabel("Workspace name").inputValue(),
    "My place",
  );
  assert(await dialog.getByLabel(/^Paseo/).isChecked());
  await dialog.getByText("Orca did not add").scrollIntoViewIfNeeded();
  await shot("partial");
  await button("Try again").click();
  await dialog.getByText("Orca did not add this folder.").waitFor();
  const choice = {
    ...{ sourceId: root, tasks: { tracker: "github" } },
    ...{ workspaceName: "My place", orchestrator: "paseo" },
  };
  assert.deepEqual(sent, [
    { ...choice, orchestrators: ["paseo", "orca"] },
    { ...choice, orchestrators: ["paseo", "orca"] },
  ]);
  // Without tasks, Ducky gets only the folder and its tools.
  await button("Change tasks").click();
  await dialog.getByLabel("Choose later").check();
  await button("Add").click();
  await dialog.getByText("Orca did not add this folder.").waitFor();
  assert.deepEqual(sent.at(-1), { sourceId: root, orchestrators: ["orca"] });

  sources = [
    {
      ...{ id: root, name: "fresh", canStart: false, orchestrators: [] },
      ...{ workspaceCount: 0, workspaces: [] },
    },
  ];
  const device = await pairedDevice(page, base);
  await page.goto(device + "/#projects");
  // Its tools forgot this folder, and the form gives it back to them.
  await map.getByText("No agent tool has it").waitFor();
  await shot("no-tool");
  await button("Actions for fresh").click();
  known.length = 0;
  await button("Add it again").click();
  await dialog.getByText("Ducky adds the folder to Paseo.").waitFor();
  await page.keyboard.press("Escape");
  // It sees the same folders, and can enter no path.
  await button("Add project").click();
  await fresh.waitFor();
  const field = dialog.getByLabel("Folder", { exact: true });
  assert.equal(await field.getAttribute("placeholder"), "Filter these folders");
  await field.fill("/work/fresh");
  await field.press("Enter");
  await dialog.getByText("No folder here has this name.").waitFor();
  assert.equal(await button("Use this path").count(), 0);
  await field.fill("fre");
  await shot("paired-device");
  await fresh.click();
  await button("Add").waitFor();
  await button("Close").click();

  // Without the default tool, Ducky takes the other one.
  absent = ["paseo"];
  await button("Add project").click();
  await fresh.click();
  await dialog.getByText("Ducky adds the folder to Orca.").waitFor();
  assert(await button("Add").isEnabled());

  // Paseo comes back and has the folder, so Ducky drops the tool that it took.
  absent = [];
  known.push("paseo");
  await again();
  await dialog.getByText("Already has this folder.").first().waitFor();
  assert.equal(await dialog.getByText("Ducky adds the folder to").count(), 0);
  await button("Close").click();

  // The choice of the owner stays, without the tool that they did not take.
  absent = ["paseo"];
  known.length = 0;
  await button("Add project").click();
  await fresh.click();
  await button("Change agents").click();
  await dialog.getByLabel(/^Orca/).uncheck();
  await dialog.getByLabel(/^Orca/).check();
  await button("Change agents").click();
  absent = [];
  known.push("paseo");
  await again();
  await dialog.getByText("Ducky adds the folder to Orca.").waitFor();
  assert.equal(await dialog.getByText("Already has this folder.").count(), 0);
  await button("Close").click();

  // A path that the owner enters before the folders arrive stays.
  reading = Promise.withResolvers();
  await page.goto(base + "/#projects");
  await button("Add project").click();
  await field.fill("/work/f");
  reading.resolve();
  await fresh.waitFor();
  assert.equal(await field.inputValue(), "/work/f");
  await field.fill("");

  // After a folder that cannot be opened, the last list comes back too.
  await dialog.getByRole("button", { name: "fresh-plain" }).click();
  await dialog.getByText("Ducky cannot open this folder.").waitFor();
  await fresh.click();
  await button("Change repository").click();
  await dialog.getByText("Ducky cannot open this folder.").waitFor();
  await fresh.waitFor();
  await button("Up").waitFor();
  await button("Close").click();

  // Without an origin and without any tool that works, the owner can still add it.
  absent = ["paseo", "orca"];
  known.length = 0;
  bare = { repository: undefined };
  await button("Add project").click();
  await fresh.click();
  await dialog.getByText("No agent tool is available now.").waitFor();
  await dialog.getByText("Choose an agent tool", { exact: true }).waitFor();
  assert(await button("Add").isDisabled());
  await shot("no-tool-works");
  await dialog
    .getByRole("group", { name: "Agents" })
    .getByLabel("None")
    .check();
  await button("Add").click();
  await dialog.getByText("Orca did not add this folder.").waitFor();
  const written = { tracker: "written", id: root };
  const without = {
    ...{ sourceId: root, orchestrators: [], workspaceId: root },
    ...{ agents: "none", code: "none", tasks: written },
  };
  assert.deepEqual(sent.at(-1), without);
  await button("Close").click();

  // It comes back with what it had, also when a tool could have the folder.
  absent = [];
  known.length = 0;
  const app = "com.example.fresh";
  const back = { agents: "none", code: "none", tasks: written, app };
  bare.links = [
    {
      ...{ name: "fresh", workspaceId: root, workspaceName: "fresh" },
      ...{ ...back, gone: false },
    },
  ];
  await button("Add project").click();
  await fresh.click();
  await dialog.getByText("You can change this later in the services").waitFor();
  assert.equal(await button("Change agents").count(), 0);
  assert.equal(await dialog.getByText("Ducky adds the folder to").count(), 0);
  await button("Add").click();
  await dialog.getByText("Orca did not add this folder.").waitFor();
  assert.deepEqual(sent.at(-1), { ...without, app });
  await button("Close").click();
  bare = {};

  // Long names stay inside a phone.
  name = "a-folder-with-a-very-long-name".repeat(6);
  await narrow();
  await button("Add project").click();
  await dialog.getByRole("button", { name: name + "-plain" }).waitFor();
  assert(await fits(dialog));
  assert(await fits(dialog.locator(".folders")));
  await shot("long-phone");
  await dialog.getByRole("button", { name: name + " Git" }).click();
  await button("Add").waitFor();
  assert(await fits(dialog));
  await shot("long-summary-phone");
});

// An account with several workspaces. The owner chooses one before any search.
const workspaces = prove(async (tools) => {
  const { page, base, dialog, button, shot, narrow, fits } = tools;
  const root = "/work/fresh";
  // The account lost this one, so it is no choice.
  let chosen = "9";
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
  await dialog.getByRole("alert").getByText(refusal).waitFor();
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

await Promise.all([
  ...[folders, projects, keyboard, keyboardAlone, alone, live],
  workspaces,
]);
