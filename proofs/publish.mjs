import { noteIn, tryAgain } from "./lib/clicks.mjs";
import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerProject } from "./lib/server.mjs";

// Takes the same view on a phone and in both themes.
function viewsOf({ page, dialog, shot, wide, narrow, fits }) {
  return async (name) => {
    for (const theme of ["light", "dark"]) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      await shot(name + "-" + theme);
      await narrow();
      assert(await fits(dialog));
      await shot(name + "-mobile-" + theme);
      await wide();
    }
  };
}

// Sending the work of a finished agent.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, nav, button, shot, board, card, preview } =
    demo;
  const { now, openLine } = demo;
  await page.goto(base + "/?demo#projects/notes/tasks/example%2Fnotes%2312");
  const views = viewsOf(demo);
  const draft = dialog.getByLabel("Open as a draft");
  await button("Open PR").waitFor();
  await views("publish-task");
  await button("Open PR").click();
  await dialog.getByText("sync-notes", { exact: true }).waitFor();
  await dialog
    .locator(".line")
    .filter({ hasText: "Changed files" })
    .getByText("3", { exact: true })
    .waitFor();
  await preview
    .getByText(/against `main`, ready for review[\s\S]*Fixes #12/)
    .waitFor();
  assert(await preview.evaluate((el) => el.scrollHeight <= el.clientHeight));
  assert(!(await draft.isChecked()));
  assert.equal(await dialog.getByText("will not link one").count(), 0);
  await draft.check();
  await preview.getByText(/as a draft/).waitFor();
  await views("publish-confirm");
  await button("Cancel").click();
  assert.equal(await dialog.getByText("Request sent").count(), 0);
  await button("Open PR").click();
  await draft.check();
  await button("Send").click();
  await page.getByText("Demo · Request sent").waitFor();
  await dialog.locator(".publish").getByText("Request sent").waitFor();
  await openLine("Agents");
  assert.equal(await button("Open PR").count(), 0);
  await views("publish-sent");
  // The agent stops before it pushes.
  await dialog.locator(".session .row").first().click();
  await button("Stop").click();
  await button("Confirm stop").click();
  await now.getByText("Not pushed", { exact: true }).waitFor();
  await now.getByRole("button", { name: "Open PR" }).click();
  assert(await draft.isChecked());
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  await map.getByText("Show all").click();
  await card("Sync notes between devices")
    .getByText("Not pushed", { exact: true })
    .waitFor();
  await shot("publish-attention");
  await board.getByText("Sync notes between devices").first().click();
  await button("Open PR").waitFor();
  await page.keyboard.press("Escape");
  await nav.getByRole("button", { name: "Overview" }).click();
  await page.keyboard.press("Control+k");
  await dialog.getByRole("textbox").fill("Port privacy controls");
  await dialog.getByText("Port privacy controls", { exact: true }).click();
  await button("Push to #8428").waitFor();
  await views("publish-agent");
  await button("Push to #8428").click();
  await preview.getByText(/update pull request #8428/).waitFor();
  assert.equal(await draft.count(), 0);
  await views("publish-push");
  // Cancel returns to the agent.
  await button("Cancel").click();
  await dialog
    .getByRole("heading", { name: "Port privacy controls" })
    .waitFor();
  await button("Push to #8428").click();
  await button("Send").click();
  await dialog.locator(".publish").getByText("Request sent").waitFor();
  await page.keyboard.press("Escape");
});

// A request that failed is sent again with the same ID.
await prove(async (tools) => {
  const { page, base, map, dialog, button, shot, preview } = tools;
  const { synthetic, scoped, projectId } = await answerProject(page);
  const views = viewsOf(tools);
  const unsent = {
    repository: "example/android",
    branch: "topic",
    base: "develop",
    files: 2,
    draft: false,
  };
  const sender = {
    ...scoped.agents.find((a) => a.id === "done"),
    unsent,
  };
  synthetic.agents = [sender];
  const sends = [];
  await page.route("**/api/page/publish", (route) => {
    const sent = route.request().postDataJSON();
    sends.push(sent);
    if (sends.length === 1)
      return route.fulfill({
        status: 409,
        json: { error: "Test refusal. Ducky sent nothing." },
      });
    const publication = {
      requestId: sent.requestId,
      agentId: sent.agentId,
      sourceId: "p1",
      draft: sent.draft,
      status: "uncertain",
      createdAt: new Date().toISOString(),
      previousUpdate: sent.updatedAt,
    };
    synthetic.publications = [publication];
    return route.fulfill({ json: { publication } });
  });
  await page.goto(base + "/#projects/" + projectId);
  await map.getByText("Finished without PR").first().click();
  await button("Open PR").click();
  await dialog.getByText("will not link one").waitFor();
  await preview.getByText(/Push normally/).waitFor();
  await views("publish-no-task");
  const request = await preview.innerText();
  await button("Send").click();
  // The form closed at the click. The reason follows, and the same form comes back.
  await button("Send").waitFor({ state: "detached" });
  const why = noteIn(dialog).getByText("Test refusal. Ducky sent nothing.");
  await why.waitFor();
  await tryAgain(page);
  await button("Send").waitFor();
  await why.waitFor();
  await preview.getByText(/Push normally/).waitFor();
  assert.equal(await preview.innerText(), request);
  await button("Send").click();
  await dialog
    .getByText("Not confirmed. Check the agent in Paseo before you send again.")
    .waitFor();
  assert(await button("Open PR").isDisabled());
  assert.deepEqual(sends[0], sends[1]);
  assert.deepEqual(sends[0], {
    requestId: sends[0].requestId,
    agentId: "done",
    updatedAt: sender.updatedAt,
    draft: false,
    prompt: request,
  });
  await shot("publish-uncertain");
  sender.unsent = { ...unsent, blocked: "Another agent is working." };
  synthetic.publications = [];
  await page.reload();
  await map.getByText("Finished without PR").first().click();
  await dialog.getByText("Another agent is working.").waitFor();
  assert(await button("Open PR").isDisabled());
  await shot("publish-blocked");
  await page.keyboard.press("Escape");
});
