import assert from "node:assert/strict";
import { prove } from "./lib/demo.mjs";
import { answerOverview, answerProject } from "./lib/server.mjs";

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
  await page.route("**/api/page/act", async (route) => {
    asked.push(route.request().postDataJSON());
    await route.fulfill(await held.promise);
  });
  const toast = page.locator(".toast");
  const button = (title) =>
    page.locator(".session").filter({ hasText: title }).locator(".agent-link");
  const says = (title, text) =>
    button(title).getByText(text, { exact: true }).waitFor();
  const open = (title) => button(title).click();
  await page.goto(base);

  await open("Work on the total");
  await says("Work on the total", "Opening…");
  await page.clock.runFor(2000);
  await says("Work on the total", "Still trying…");
  // Until the answer, and a second click asks nothing.
  await page.clock.runFor(20_000);
  await says("Work on the total", "Still trying…");
  await button("Work on the total").click({ force: true });
  assert.equal(await toast.count(), 0);
  await shot("tries");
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
  await says("Work on the total", "Open in Orca");
  await page.clock.runFor(60_000);
  await toast.getByText(error).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("refused-phone");
  await page.setViewportSize({ width: 1500, height: 1000 });
  await toast.getByRole("button", { name: "Close" }).click();
  await toast.waitFor({ state: "hidden" });
  console.log("a refusal says why, and where to look");

  held = Promise.withResolvers();
  await open("Work of this Mac");
  await page.clock.runFor(3000);
  await says("Work of this Mac", "Open in Orca");
  held.resolve({ json: { id: "two" } });
  await toast.getByText("Opened in Orca", { exact: true }).waitFor();
  assert.deepEqual(asked, [
    ...Array(2).fill({ type: "open", id: computer + "_one" }),
    { type: "open", id: "two" },
  ]);
  console.log("an agent of this Mac opens as before");
});

// The conversation of a project. Orca shows the one of another computer itself, and only the
// folder of one of this Mac.
await prove(async ({ page, base, map }) => {
  const { projectId, scoped, synthetic } = await answerProject(page);
  const title = "Current conversation";
  await page.route("**/api/page/act", (route) =>
    route.fulfill({ json: { ok: true } }),
  );
  const answers = [
    ["computer-1a2b3c4d_talk", "Opened in Orca"],
    ["talk", `Orca shows the folder of this project. Look for “${title}”.`],
  ];
  for (const [id, answer] of answers) {
    const talk = {
      ...{ ...scoped.agents[0], id, title, chat: projectId, taskLinks: [] },
      ...{ orchestrator: "orca", canOpen: true, url: undefined },
      ...{ status: "idle", unread: false, taskId: undefined },
    };
    Object.assign(synthetic, {
      agents: [talk],
      computers: [
        {
          ...{ id: "computer-1a2b3c4d", name: "Garage", state: "ready" },
          tools: ["orca"],
        },
      ],
      chats: [
        {
          ...{ id: crypto.randomUUID(), projectId, orchestrator: "orca" },
          ...{ agentId: id, createdAt: new Date().toISOString() },
          state: { kind: "open" },
        },
      ],
    });
    scoped.agents = [talk];
    await page.goto("about:blank");
    await page.goto(base + "/#projects/" + projectId);
    await map
      .getByRole("group", { name: "Conversations" })
      .getByRole("button", { name: /^Project chat/ })
      .click();
    await page.locator(".toast").getByText(answer, { exact: true }).waitFor();
  }
  console.log("a conversation says what Orca shows");
});
