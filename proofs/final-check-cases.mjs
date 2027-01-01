import assert from "node:assert/strict";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerCheck } from "./lib/final-check.mjs";
import { answerProject } from "./lib/server.mjs";
import { areaViewsOf, viewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

const fresh = "Share a plant with a friend";

// The form of a start says who merges, before the start.
await proveDemo(async (demo) => {
  const { page, base, dialog, button, rows, tabs, pickBot } = demo;
  const { newAgent, openMore } = demo;
  const views = viewsOf(demo);
  const { keyboard } = page;
  await page.goto("about:blank");
  await page.goto(base + "/?demo#projects/plants");
  await tabs.getByText("Tasks").click();
  await rows.getByText(fresh).click();
  await openMore();
  await newAgent.click();
  await pickBot("Gardener");
  const steps = dialog.getByRole("list", { name: "Next steps" });
  const end = async () =>
    (await steps.getByRole("listitem").last().innerText())
      .replace(/\s+/g, " ")
      .trim();
  await steps.waitFor();
  assert.equal(await end(), "Ducky merges");
  await dialog.getByText("Nobody else looks at it before.").waitFor();
  await views("form");
  const own = dialog.getByLabel("I merge this one myself");
  await own.focus();
  await keyboard.press("Space");
  assert.equal(await end(), "You merge");
  // Its prompts can be read, also those for what it sends back.
  const names = () => dialog.getByRole("tab").allTextContents();
  await button("See the full prompts").click();
  assert.deepEqual((await names()).slice(-2), [
    "Final check",
    "Sent back · Finish the work",
  ]);
  await dialog.getByRole("tab", { name: "Final check", exact: true }).click();
  const prompt = dialog.getByRole("tabpanel", { name: "Final check" });
  await prompt.getByText("You are the last one who looks").waitFor();
  assert(
    (await prompt.locator("mark").allTextContents()).includes(
      "<key of this check>",
    ),
  );
  await views("form-prompt");
  await button("Back").click();
  // Without the check, Ducky merges nothing, so the choice goes away.
  const group = dialog.getByRole("group", {
    name: "Final check for this task",
  });
  await group.getByRole("checkbox").focus();
  await keyboard.press("Space");
  assert.equal(await group.getByRole("checkbox").isChecked(), false);
  assert.equal(await end(), "You merge");
  assert.equal(await own.count(), 0);
  await button("See the full prompts").click();
  assert.equal((await names()).includes("Final check"), false);
  await button("Back").click();
  await views("form-without");
});

// A project where the Chief of Staff merged before it could answer. The offer comes once.
await prove(async (tools) => {
  const { page, base, button, map, tabs } = tools;
  const area = areaViewsOf(tools);
  const { synthetic, projectId } = await answerProject(page);
  const { sourceId } = synthetic.projects.find((p) => p.id === projectId);
  const chief = bot(sourceId, "Boss", { kind: "chief" });
  synthetic.bots = [chief];
  const since = new Date().toISOString();
  synthetic.workflows = {
    ...{ runs: [], answering: [] },
    saved: [{ sourceId, on: true, openPR: true, final: chief.id }],
    merging: [{ sourceId, by: "lead", since, guarded: [] }],
  };
  const changes = [];
  await page.route("**/api/workflows", (route) => {
    const request = route.request().postDataJSON();
    changes.push(request);
    const { by } = request;
    synthetic.workflows.answering = [{ sourceId, by }];
    return route.fulfill({ json: {} });
  });
  await page.goto(base + "/#projects/" + projectId);
  await tabs.getByText("Workflow").click();
  const last = workflowIn(page).line("Merge");
  await last.open();
  const offer = map.getByRole("region", { name: "Answers to blocked agents" });
  await offer.waitFor();
  await area("offer", offer);
  await button("I answer them").focus();
  await page.keyboard.press("Enter");
  await offer.waitFor({ state: "detached" });
  assert.deepEqual(changes, [{ type: "answering", sourceId, by: "you" }]);
  await page.reload();
  await last.open();
  await last.choice("Who merges?").group.waitFor();
  assert.equal(await offer.count(), 0);
});

// A check that gave no answer leaves work that nobody checked.
await prove(async (tools) => {
  const { page, button, dialog, now } = tools;
  const views = viewsOf(tools);
  const at = new Date().toISOString();
  const reason = "The final check gave no answer. The agent failed.";
  const { check, id, posts } = await answerCheck(tools, {
    events: [{ kind: "asked", at, reason }],
  });
  await now.getByText("Nobody checked the work as it is now.").waitFor();
  assert.equal(await dialog.getByLabel("Your answer").inputValue(), "");
  const again = dialog.locator("button.primary", {
    hasText: "New final check",
  });
  assert.equal(await now.locator(".primary").count(), 1);
  await views("nobody-checked");
  await again.focus();
  await page.keyboard.press("Enter");
  await button("New final check").waitFor();
  assert.deepEqual(posts, [{ type: "recheck", id, check }]);
});

// What the owner writes stays until it is sent, whatever the server answers.
await prove(async (tools) => {
  const { page, base, button, dialog, now, openLine } = tools;
  const views = viewsOf(tools);
  const { keyboard } = page;
  const old = "Keep the old rows.";
  const { address, at, check, id, posts, run, server, workflows } =
    await answerCheck(tools, {
      answer: {
        ...{ kind: "ask", at: new Date().toISOString(), because: "loss" },
        ...{ question: "Can the old rows go?", reason: "They are gone then." },
        recommend: { do: "send", message: old },
      },
    });
  await page
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  const field = dialog.getByLabel("Your answer");
  const again = button("New final check");
  const decisions = dialog.getByRole("region", {
    name: "Decisions",
    exact: true,
  });
  const alert = now.locator(".click-note");
  const notSent = dialog.getByRole("region", {
    name: "Text that was not sent",
  });
  const request = { type: "recheck", id, check };
  const press = async (target) => {
    await target.focus();
    await keyboard.press("Enter");
  };
  const refused = async () => {
    const sent = page.waitForRequest("**/api/workflows");
    await press(again);
    await sent;
    await alert.waitFor();
  };
  const reopen = async () => {
    await button("Close").click();
    await dialog.waitFor({ state: "detached" });
    await page.goto("about:blank");
    await page.goto(address);
    await openLine("Decisions");
  };

  // A recommendation is not a text of the owner until they change it.
  server.answer = (route) => route.abort();
  await now.getByText("Send to the author gives it to Builder.").waitFor();
  await now
    .getByText("New final check does not use it, unless you change it.")
    .waitFor();
  assert.equal(await field.inputValue(), old);
  await refused();
  assert.deepEqual(posts, [request]);
  assert.equal(await field.inputValue(), old);
  // An empty field is no text, and leaves nothing behind.
  await field.fill(" ");
  await refused();
  assert.deepEqual(posts[1], request);
  await reopen();
  assert.equal(await field.inputValue(), old);

  // Without an answer of Ducky, the text stays, also when the panel is closed.
  const text = "The old rows can go.\nLook at the new ones.";
  await field.fill(text);
  await now.getByText("New final check gives it to Boss.").waitFor();
  const suggested = now.getByText("Recommended", { exact: true });
  assert.equal(await suggested.count(), 0);
  await field.fill(old);
  await suggested.waitFor();
  await field.fill(text);
  await refused();
  assert.deepEqual(posts[2], { ...request, text });
  assert.equal(await field.inputValue(), text);
  assert.equal(await notSent.count(), 0);
  await views("not-answered");
  await reopen();
  assert.equal(await field.inputValue(), text);

  // The page is old: another check asks something else now.
  const next = crypto.randomUUID();
  const refusal = "This workflow changed. Check it again.";
  server.answer = (route) => {
    run.checks[0].events = [{ kind: "outdated", at }];
    run.checks[1] = {
      ...{ requestId: next, head: "d".repeat(40), base: "main", at },
      answer: { kind: "merge", at, reason: "All is done." },
      events: [],
    };
    return route.fulfill({ status: 409, json: { error: refusal } });
  };
  await refused();
  await alert.getByText(refusal).waitFor();
  // Beside the text, and not after all the lines.
  const { y } = await alert.boundingBox();
  assert(y < (await dialog.locator(".task-lines").boundingBox()).y);
  // The text stays in its field until the owner asks for what is new.
  await now.getByText("This changed while you were writing.").waitFor();
  assert.equal(await field.inputValue(), text);
  await views("changed-while-writing");
  await press(button("Show what is new"));
  await notSent.waitFor();
  assert.equal(await notSent.locator(".words").innerText(), text);
  await dialog.getByText("Ask for a change, or for a new check").click();
  const change = dialog.getByLabel("What must change");
  assert.equal(await change.inputValue(), "");
  await views("not-sent");
  // The next text does not take its place, and both are there again.
  await change.fill("Another text.");
  await reopen();
  assert.equal(await notSent.locator(".words").innerText(), text);
  assert(await change.isVisible());
  assert.equal(await change.inputValue(), "Another text.");
  await press(notSent.getByRole("button", { name: "Copy" }));
  await page.locator(".toast").filter({ hasText: "Text copied" }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), text);
  await press(notSent.getByRole("button", { name: "Remove" }));
  await notSent.waitFor({ state: "detached" });
  await dialog.locator("[data-line=decisions] > summary:focus").waitFor();
  assert.equal(await change.inputValue(), "Another text.");

  // Ducky took the text, and its answer got lost.
  const wrote = { kind: "again", at, text: "Another text." };
  server.answer = (route) => {
    run.checks[1].events = [wrote];
    run.state = { kind: "waiting", step: "final" };
    return route.abort();
  };
  await press(again);
  await dialog.getByText("“Another text.”").waitFor();
  assert.equal(await notSent.count(), 0);
  // It stays on screen when its check fails, and another one starts.
  const another = (events) => ({
    ...{ requestId: crypto.randomUUID(), head: "d".repeat(40), base: "main" },
    ...{ at, events },
  });
  run.checks.push(
    another([{ kind: "again", at, failed: "Its agent failed." }]),
  );
  run.checks.push(another([]));
  await reopen();
  assert.equal(await notSent.count(), 0);
  await dialog.getByText("“Another text.”").waitFor();
  assert.equal(await decisions.locator("details").count(), 4);
  assert.equal(await decisions.locator("details[open]").count(), 2);

  // The last text to the author led to nothing. It is a text of the owner as it is.
  run.checks.splice(1);
  const asked = { kind: "asked", at, reason: "Its agent pushed nothing." };
  const sent = { kind: "sent", at, to: "author", requestId: next };
  run.checks[0].events = [
    ...[{ ...sent, text: "The first text." }, asked],
    ...[{ ...sent, text: old }, asked],
  ];
  run.state = { kind: "ready", at, open: 0 };
  delete run.botId;
  workflows.merging = [];
  server.answer = (route) => {
    run.state = { kind: "waiting", step: "final" };
    return route.fulfill({ json: { ok: true } });
  };
  await reopen();
  await now.getByText("This is your last text", { exact: true }).waitFor();
  assert.equal(await field.inputValue(), old);
  // The author had no bot, and the owner merges now.
  await dialog.getByText("gives it to the bot that wrote the code").waitFor();
  assert.equal(await dialog.getByText("Ducky merges it").count(), 0);
  // The same words as before were not sent again.
  await field.fill("The first text.");
  await reopen();
  assert.equal(await field.inputValue(), "The first text.");
  // Ducky asks something else about the same check.
  run.checks[0].events.push({ ...asked, reason: "It has conflicts." });
  await reopen();
  await notSent.getByText("The first text.").waitFor();
  assert.equal(await field.inputValue(), old);
  const answered = page.waitForResponse("**/api/workflows");
  await press(again);
  await again.waitFor({ state: "detached" });
  await answered;
  assert.deepEqual(posts.at(-1), { ...request, text: old });
});
