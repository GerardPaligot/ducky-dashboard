import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerProject } from "./lib/server.mjs";
import { areaViewsOf } from "./lib/views.mjs";

// The proof of each success criterion, before the owner merges, on a computer and on a phone.
const taskAt = (number, line = "") =>
  `projects/plants/tasks/${encodeURIComponent("example/plants#" + number)}${line}`;

const older = "About an older commit";

await proveDemo(async (demo) => {
  const { page, base, button, dialog, now, narrow, wide, fits } = demo;
  const { keyboard } = page;
  const area = areaViewsOf(demo);
  const visit = async (address) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + address);
    await now.waitFor();
  };
  const part = (name) => dialog.getByRole("region", { name, exact: true });
  const proof = part("Proof");
  const rows = proof
    .getByRole("list", { name: "Success criteria" })
    .locator("> li");
  const lineOf = (name) =>
    dialog
      .locator("details.task-line > summary")
      .filter({ has: page.getByRole("heading", { name, exact: true }) });
  const line = lineOf("Proof");
  const states = () => rows.locator(".status").allTextContents();
  const row = (about) => rows.filter({ hasText: about });
  const focused = (at) => at.evaluate((el) => el === document.activeElement);
  // The line, the card and the confirmation of the merge say the same.
  const everywhere = async (result, merge) => {
    await line.getByText(result, { exact: true }).waitFor();
    await now.getByText(result, { exact: true }).waitFor();
    await now.getByRole("button", { name: merge }).first().click();
    const fact = dialog
      .locator(".line")
      .filter({ hasText: "Success criteria" });
    await fact.getByText(result, { exact: true }).waitFor();
    assert.equal(await fact.getByText(older).count(), 0);
    // It never holds back the button.
    assert(await button("Merge").isEnabled());
    return fact;
  };

  for (const [size, resize] of [
    ["computer", wide],
    ["phone", narrow],
  ]) {
    await resize();
    // Everything is proven.
    await visit(taskAt(89));
    const ids = await dialog
      .locator("details.task-line")
      .evaluateAll((all) => all.map((el) => el.dataset.line));
    assert.equal(ids[ids.indexOf("proof") + 1], "reports");
    // The button of the card goes to the list.
    await now.getByRole("button", { name: "See the proof" }).click();
    await rows.first().waitFor();
    assert(await focused(line));
    assert.deepEqual(await states(), Array(5).fill("Works"));

    // With the keyboard: a row, and an image in full size.
    await keyboard.press("Tab");
    assert(await focused(rows.first().locator("summary")));
    await keyboard.press("Enter");
    const image = rows.first().getByRole("button", {
      name: "After: List of the plants, Wide screen",
    });
    await image.focus();
    await keyboard.press("Enter");
    await dialog.getByRole("group", { name: "Image in full size" }).waitFor();
    await keyboard.press("Escape");
    await page.locator(".screenshot-viewer").waitFor({ state: "detached" });
    assert(await fits(dialog), size);
    await area("images-" + size, proof, rows.first());
    await resize();

    // The video plays only when the owner starts it.
    const second = row("without a new start");
    await second.locator("summary").click();
    const video = second.getByLabel("Video: Choose by room");
    await video.evaluate(
      (el) =>
        el.readyState > 0 ||
        new Promise((done) =>
          el.addEventListener("loadedmetadata", done, { once: true }),
        ),
    );
    assert.deepEqual(
      await video.evaluate((el) => [el.paused, el.controls, el.duration]),
      [true, true, 2],
    );
    await video.evaluate((el) => el.play());
    await page.waitForFunction(
      (el) => el.currentTime > 0,
      await video.elementHandle(),
    );
    await area("video-" + size, proof, second);
    await resize();

    // A count of an older commit, by the author, and a check of CI.
    const third = row("No plant is lost");
    await third.getByText(older).waitFor();
    await third.getByText("Nobody else checked it").waitFor();
    await third.locator("summary").click();
    await third.getByText("214 plants").first().waitFor();
    await third
      .getByText(/^The commit after it only changes the list/)
      .waitFor();
    const bug = row("after a restart");
    await bug.locator("summary").click();
    await bug.getByText("The plant is in no room").waitFor();
    assert.equal(await bug.getByText(older).count(), 0);
    await row("The other lists").getByText("CI: Unit tests").waitFor();
    assert(await fits(dialog), size);
    await area("proven-" + size, proof, third);
    await resize();
    await everywhere("5 of 5 proven", /^Merge /);
    await area("merge-" + size, dialog);
    await resize();

    // One is not checked, and comes first with its reason.
    await visit(taskAt(100, "/proof"));
    await rows.first().waitFor();
    assert.deepEqual(await states(), ["Not checked", "Works", "Works"]);
    await rows.first().locator("summary").click();
    await rows
      .first()
      .getByText(/^No bot has a phone/)
      .waitFor();
    await row("change nothing else")
      .locator("small")
      .getByText("Read in the code")
      .waitFor();
    assert(await fits(dialog), size);
    await area("missing-" + size, proof);
    await resize();
    // From a report to the list.
    await lineOf("Reports").click();
    const reports = part("Reports");
    await reports.locator("summary").first().click();
    await line.click();
    await proof.waitFor({ state: "hidden" });
    await reports.getByRole("button", { name: "See the proof" }).click();
    await proof.waitFor();
    assert(await focused(line));
    await now.scrollIntoViewIfNeeded();
    await area("card-" + size, now);
    await resize();
    await everywhere("2 of 3 proven · 1 not checked", /^Merge /);
  }
});

// What the demo does not have: files that are gone or broken, a failure, a text that looks
// like a page, a list about another commit, and a task without its texts.
await prove(async (demo) => {
  const { page, base, button, dialog, map, narrow, fits, openLine, shot } =
    demo;
  const { projectId, scoped, synthetic } = await answerProject(page);
  const [head, before] = ["b".repeat(40), "a".repeat(40)];
  const [id, tester] = [1, 2].map(
    (n) => `40000000-0000-4000-8000-00000000000${n}`,
  );
  const at = new Date().toISOString();
  const pull = {
    ...{ number: 7, title: "Sort the list", branch: "topic", taskIds: ["123"] },
    url: "https://github.com/example/android/pull/7",
    ...{ baseRefName: "main", headRefOid: head, mine: true, unresolved: 0 },
    ...{ ci: "passed", review: "approved", mergeState: "allowed" },
    ...{ isCrossRepository: false, conflicts: false },
  };
  const run = {
    ...{ id, projectId, taskId: "123", title: "Synthetic task", createdAt: at },
    pull: { number: 7, url: pull.url },
    state: { kind: "ready", at, open: 0 },
    steps: [
      { id: "code", requestId: id },
      { id: "review", requestId: tester, use: "tester", review: "done" },
    ],
    reports: [{ id: tester, use: "tester", state: "checked", commit: head }],
    proof: { proven: 2, failed: 1, unchecked: 0, commit: before },
  };
  const tried = { way: "steps", how: "Open <b>the list</b>" };
  const criteria = [
    {
      ...{ number: 1, about: "The list shows", state: "met" },
      proof: {
        ...{ kind: "screen", ...tried, result: "It shows" },
        ...{ images: ["the-list"], video: true },
      },
    },
    {
      ...{ number: 2, about: "<img src=x> The order moves", state: "met" },
      proof: {
        ...{ kind: "screen", ...tried, result: "It moves" },
        ...{ images: ["the-order"], video: true },
      },
    },
    {
      ...{ number: 3, about: "The list opens fast", state: "not met" },
      proof: {
        ...{ kind: "speed", way: "run", how: "npm run speed", unit: "ms" },
        ...{ runs: 5, result: "It got slower" },
        before: { middle: 200, min: 190, max: 220 },
        after: { middle: 1400, min: 1300, max: 1500 },
      },
    },
  ];
  const report = {
    ...{ id: tester, runId: id, profile: "tester", at, commit: head },
    ...{ state: "checked", checked: [], notChecked: [], criteria },
    told: criteria.map(({ number, state }) => ({
      ...{ number, line: number, state, proven: true },
    })),
  };
  for (const data of [synthetic, scoped])
    Object.assign(data, {
      ...{ errors: {}, prs: [pull] },
      workflows: { saved: [], runs: [run] },
      screenshots: [
        {
          ...{ url: pull.url, commit: head, outdated: false, takenAt: at },
          pairs: [],
          video: {
            ...{ src: "/api/screenshots/broken", type: "video/mp4" },
            ...{ seconds: 3, title: "The order", from: tester, commit: head },
          },
        },
      ],
    });
  let answer;
  await page.route("**/api/page/findings?*", (route) =>
    route.fulfill(
      answer
        ? { json: { reviews: [], findings: [], ...answer } }
        : { status: 500, json: { error: "Ducky could not read them." } },
    ),
  );
  await page.route("**/api/page/screenshot?*", (route) =>
    route.fulfill({ status: 404, json: { error: "Proof" } }),
  );
  await page.route("**/api/page/merge-offer?**", (route) =>
    route.fulfill({
      json: {
        ...{ url: pull.url, number: 7, title: pull.title, head },
        ...{ base: "main", commits: 1, files: 1, closes: [] },
        ...{ methods: ["squash"], preferred: "squash" },
        ...{ deletesBranch: true, unresolved: 0 },
      },
    }),
  );
  const open = async () => {
    await page.goto("about:blank");
    await page.goto(`${base}/#projects/${projectId}/tasks/123`);
    await openLine("Proof");
  };
  await open();
  const proof = dialog.getByRole("region", { name: "Proof", exact: true });
  const rows = proof
    .getByRole("list", { name: "Success criteria" })
    .locator("> li");
  // A failure is no empty list.
  await proof.getByRole("alert").getByText("could not read").waitFor();
  assert.equal(await rows.count(), 0);
  answer = { reports: [report] };
  await proof.getByRole("button", { name: "Retry" }).click();
  await rows.first().waitFor();
  assert.deepEqual(await rows.locator(".status").allTextContents(), [
    ...["Does not work", "Works", "Works"],
  ]);
  for (const row of await rows.locator("summary").all()) await row.click();
  await rows.first().getByText("1,400 ms (1,300 to 1,500)").waitFor();
  // Texts of an agent are only text.
  await proof.getByText("<img src=x> The order moves").waitFor();
  await proof.getByText("Open <b>the list</b>").first().waitFor();
  const gone = "Ducky does not have this image any more.";
  assert.equal(await proof.getByText(gone).count(), 2);
  assert.equal(await proof.locator("img, video").count(), 0);
  assert.equal(await proof.getByText("This video did not load.").count(), 2);
  await narrow();
  assert(await fits(dialog));
  await proof.scrollIntoViewIfNeeded();
  await shot("gone-phone");

  // The last final check saw another commit than the one to merge.
  await page.goto("about:blank");
  await page.goto(base + "/#pull-requests");
  await map.getByRole("button", { name: /^Merge .*#7$/ }).click();
  const fact = dialog.locator(".line").filter({ hasText: "Success criteria" });
  await fact.getByText("2 of 3 proven · 1 does not work").waitFor();
  // A warning has the colour of the other ones.
  const colorOf = (locator) =>
    locator.evaluate((e) => getComputedStyle(e).color);
  assert.equal(
    await colorOf(fact.getByText(older)),
    await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement("p"));
      probe.className = "waiting";
      const { color } = getComputedStyle(probe);
      probe.remove();
      return color;
    }),
  );
  assert(await button("Merge").isEnabled());
  await shot("older-phone");

  // Another test took the video since, and then the texts went away.
  synthetic.screenshots[0].video.from = id;
  scoped.screenshots[0].video.from = id;
  await open();
  await rows.first().waitFor();
  for (const row of await rows.locator("summary").all()) await row.click();
  const noVideo = "Ducky does not have this video any more.";
  await proof.getByText(noVideo).first().waitFor();

  // Ducky refused the video of this test, and the row says why.
  const why = "The video is longer than 30 seconds.";
  for (const data of [synthetic, scoped])
    data.screenshots[0].noVideo = { from: tester, why };
  await open();
  await rows.first().waitFor();
  for (const row of await rows.locator("summary").all()) await row.click();
  await proof.getByText(why).first().waitFor();
  assert.equal(await proof.getByText(noVideo).count(), 0);

  // The card of a workflow without a final check has the count beside its button.
  // The pull request has the first card here, once no agent is there.
  for (const data of [synthetic, scoped]) data.agents = [];
  await page.goto("about:blank");
  await page.goto(`${base}/#projects/${projectId}/tasks/123`);
  const card = dialog.locator(".proof-result");
  await card.getByText("2 of 3 proven · 1 does not work").waitFor();
  await card.getByRole("button", { name: "See the proof" }).waitFor();
  await card.scrollIntoViewIfNeeded();
  await shot("ready-phone");
  // So does the one of its pull request.
  await dialog.getByRole("button", { name: /Ready to merge/ }).click();
  await dialog.getByText("Its workflow").waitFor();
  await card.getByText("2 of 3 proven · 1 does not work").waitFor();
  assert.equal(await card.count(), 1);

  // The header of the images names their commit already.
  await openLine("Screens");
  const film = dialog.locator(".screenshots .screenshot-video").last();
  await film.getByText("Video of 3 s").waitFor();
  assert.equal(await film.getByText("Commit").count(), 0);

  await openLine("Reports");
  const link = dialog.locator(".reports details > .inline-action").first();
  await dialog.locator(".reports details > summary").first().click();
  await link.waitFor();
  assert.equal(
    await link.evaluate((e) => getComputedStyle(e).marginTop),
    "8px",
  );
  await shot("reports-phone");
  const { checked: _, criteria: __, notChecked: ___, ...bare } = report;
  answer = { reports: [bare] };
  await open();
  await rows.getByText("Criterion 3").waitFor();
  await rows.first().locator("summary").click();
  await rows
    .first()
    .getByText(/^Ducky removes the texts 90 days/)
    .waitFor();
});
