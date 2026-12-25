import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerOverview } from "./lib/server.mjs";

const again = "Try again";

// What an agent last wrote, from the demo.
await proveDemo(async (demo) => {
  const { page, base, dialog, button, nav, map } = demo;
  const { shot, wide, narrow, fits } = demo;
  await page
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  const open = async (title) => {
    await page.keyboard.press("Escape");
    await nav.getByRole("button", { name: /^Overview/ }).click();
    await map.getByText(title, { exact: true }).first().click();
    await dialog.getByRole("heading", { name: "Last message" }).waitFor();
  };
  const message = dialog.locator(".answer");
  const height = () => message.evaluate((el) => el.clientHeight);

  await open("Review tab restoration");
  await button("Show all").waitFor();
  const short = await height();
  // The message comes before the changes.
  const titles = await dialog.locator("section > h2").allInnerTexts();
  assert.match(titles.join("|"), /^Last message.*\|Changes/s);
  await button("Show all").click();
  assert((await height()) > short);
  await message.getByRole("heading", { name: "What to fix" }).waitFor();
  await message.getByRole("cell", { name: "Reopen one tab" }).waitFor();
  assert.equal(await message.locator("pre code").count(), 1);
  assert.equal(await message.getByRole("checkbox").count(), 3);
  await message.getByText("<input autofocus>").waitFor();
  await button("Copy").click();
  await page.getByText("Answer copied").waitFor();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(copied, /^## Result\n[\s\S]*guide to focus[\s\S]*\n$/);
  for (const theme of ["light", "dark"]) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    for (const [size, suffix] of [
      [wide, ""],
      [narrow, "-mobile"],
    ]) {
      await size();
      for (const [name, state] of [
        ["Show all", "all"],
        ["Show less", "short"],
      ]) {
        if (await button(name).count()) await button(name).click();
        await message.scrollIntoViewIfNeeded();
        assert(await fits(dialog));
        await shot(`${state}${suffix}-${theme}`);
      }
    }
    await wide();
  }

  await open("Restore focus on reopen");
  await dialog.getByText(/so this is not its final answer/).waitFor();
  assert.equal(await button("Show all").count(), 0);
  await page.goto(base + "/?demo#projects/notes/tasks/example%2Fnotes%2319");
  await dialog.getByText("Search while typing").first().click();
  await dialog.getByText("No answer yet", { exact: true }).waitFor();
  assert.equal(await button("Copy").count(), 0);
});

// A server that fails, then sends a message written by a stranger.
await prove(async (demo) => {
  const { page, base, map, dialog, button, narrow, fits, shot } = demo;
  const outside = [];
  page.on("request", (r) => {
    if (!r.url().startsWith(base)) outside.push(r.url());
  });
  await answerOverview(page);
  const long = "/a/very/long/path".repeat(20);
  let reply = { status: 502, json: { error: "Paseo did not answer." } };
  let reads = 0;
  await page.route("**/api/answer?*", (route) => {
    reads++;
    return route.fulfill(reply);
  });
  await page.clock.install();
  await page.goto(base);
  await map.getByText("Test session").first().waitFor();
  assert.equal(reads, 0);
  await map.getByText("Test session").first().click();
  await dialog.getByText("Paseo did not answer.").waitFor();
  // The rest of the panel still works.
  await dialog.getByRole("heading", { name: /^Changes/ }).waitFor();
  await dialog.getByRole("link", { name: "Open in Paseo" }).waitFor();
  await shot("failed");
  const text = [
    '<img src="https://evil.example/a.png" onerror="alert(1)">',
    "![Chart](https://evil.example/b.png)",
    "[Click](javascript:alert(1)) [Plain](http://evil.example)",
    "[Guide](https://example.com/guide)",
    long,
    "`" + long + "`",
    "```\n" + long + "\n```",
    "| A | B |\n| --- | --- |\n| " + long + " | b |",
  ].join("\n\n");
  reply = { json: { text, whole: false, working: true } };
  await button(again).click();
  const message = dialog.locator(".answer");
  await message.getByText("<img src=").waitFor();
  await message.getByText("[Image: Chart]").waitFor();
  assert.equal(await message.locator("img").count(), 0);
  assert.deepEqual(
    await message
      .getByRole("link")
      .evaluateAll((all) => all.map((el) => el.getAttribute("href"))),
    ["https://example.com/guide"],
  );
  await dialog.getByText(/may have left out a part of this message/).waitFor();
  await narrow();
  await button("Show all").click();
  assert(await fits(dialog));
  await shot("hostile-mobile");
  // The next refresh of the page brings the next message.
  const before = reads;
  reply = { json: { text: "Second message", whole: true, working: true } };
  await page.clock.fastForward(15000);
  await message.getByText("Second message").waitFor();
  assert(reads > before);
  // A message that cannot be formatted does not take the page with it.
  const nested = ">".repeat(20000) + "deep";
  reply = { json: { text: nested, whole: true, working: true } };
  await page.clock.fastForward(15000);
  await message.locator("pre").getByText("deep").waitFor();
  await dialog.getByRole("heading", { name: /^Changes/ }).waitFor();
  assert.deepEqual(outside, []);
});
