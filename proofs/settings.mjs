import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerOverview } from "./lib/server.mjs";

const names = ["Local projects", "Agents", "Devices", "Updates"];

// Whether all of it is on screen.
const inside = (target) =>
  target.evaluate((el) => {
    const { top, left, bottom, right } = el.getBoundingClientRect();
    return (
      top >= 0 && left >= 0 && bottom <= innerHeight && right <= innerWidth
    );
  });

// A project that is not selected takes its agents and runs with it.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, unread, investigate } = demo;
  const start = button("Investigate with dstack");
  await investigate();
  await page.getByRole("textbox").fill("Review new settings");
  await button("Start run").click();
  await button("Local projects").click();
  const android = map.getByRole("checkbox", { name: /Android/ });
  assert(await android.isChecked());
  await page.getByText("Demo · Run started").waitFor({ state: "hidden" });

  // A selection that is not saved is lost with the page.
  await android.uncheck();
  await button("Agents").click();
  await button("Local projects").click();
  assert(await android.isChecked());
  assert(await button("Save selection").isDisabled());
  await button("Crashes").click();
  await map.getByText("WebView.onTouchEvent").click();
  await start.waitFor();
  await page.keyboard.press("Escape");

  await button("Local projects").click();
  await android.uncheck();
  await button("Save selection").click();
  await button("Overview").click();
  await map.getByText("No agents to display.").waitFor();
  assert.equal(await page.getByText("Review tab restoration").count(), 0);
  await button("Crashes").click();
  await map.getByText("WebView.onTouchEvent").click();
  await dialog.getByRole("heading", { name: "WebView.onTouchEvent" }).waitFor();
  assert.equal(await start.count(), 0);
  await page.keyboard.press("Escape");
  await button("Local projects").click();
  await android.check();
  await button("Save selection").click();
  await button("Projects").click();
  await map.getByText("Browser", { exact: true }).click();
  await unread.getByText("Review tab restoration").waitFor();
  await page.getByText("Selection saved").waitFor({ state: "hidden" });
});

// Each subject has its page and its address, on a computer and on a phone.
await proveDemo(async (demo) => {
  const { page, base, map, nav, button, shot, narrow, wide, fits } = demo;
  const title = (name) =>
    map.getByRole("heading", { level: 1, name, exact: true });
  const content = {
    "Local projects": map.getByRole("heading", {
      name: /^Projects .* selected/,
    }),
    Agents: map.getByLabel("Default orchestrator"),
    Devices: map.getByText("has no address for other devices yet"),
    Updates: map.getByRole("heading", { name: /^Version/ }),
  };
  const group = nav
    .locator(":scope > div")
    .filter({ hasText: "Configuration" })
    .locator("xpath=self::*|following-sibling::*")
    .getByRole("button");
  assert.deepEqual(
    await group.evaluateAll((all) =>
      all.map((entry) => entry.getAttribute("aria-label")),
    ),
    names,
  );
  assert.equal(await button("Settings").count(), 0);

  for (const name of names) {
    const address = "#" + name.toLowerCase().replace(" ", "-");
    await button(name).click();
    assert.equal(new URL(page.url()).hash, address);
    await page.reload();
    await title(name).waitFor();
    await content[name].waitFor();
    assert.equal(await button(name).getAttribute("aria-current"), "page");
    await page.evaluate(() => document.fonts.ready);
    await shot(address.slice(1) + "-dark");
    await button("Light mode").click();
    await shot(address.slice(1) + "-light");
    await narrow();
    assert(await fits(map), name + " is too wide for a phone.");
    await shot(address.slice(1) + "-phone-light");
    await button("Dark mode").click();
    await shot(address.slice(1) + "-phone-dark");
    await wide();
  }
  await button("Devices").click();
  await button("Turn on notifications").waitFor();

  // This browser keeps the default orchestrator.
  await button("Agents").click();
  const tool = content.Agents;
  assert.equal(await tool.inputValue(), "paseo");
  await tool.selectOption("orca");
  await page.reload();
  await tool.waitFor();
  assert.equal(await tool.inputValue(), "orca");

  // The address from before the pages were split.
  await page.goto(base + "/?demo#settings");
  await title("Local projects").waitFor();
  await page.reload();
  await title("Local projects").waitFor();

  // The mark beside Updates goes away with the update.
  await button("Updates").click();
  const mark = button("Updates").locator(".mark");
  const marked = "Updates · Update available";
  assert.equal(await button("Updates").getAttribute("title"), marked);
  assert.equal(await nav.locator(".mark").count(), 1);
  assert(await mark.isVisible());
  await button("Toggle sidebar").click();
  assert(await mark.isVisible());
  assert(await inside(mark));
  await shot("mark-collapsed");
  await button("Toggle sidebar").click();
  await narrow();
  assert(await mark.isVisible());
  assert(await inside(mark));
  await button("Update").click();
  await button("Confirm update").click();
  await map.getByText("Up to date").waitFor({ timeout: 10000 });
  assert.equal(await mark.count(), 0);
  assert.equal(await button("Updates").getAttribute("title"), "Updates");
  await shot("updated-phone");

  // The last entry can be reached in a low window.
  for (const width of [1500, 390]) {
    await page.setViewportSize({ width, height: 320 });
    const last = button("Updates");
    const hidden = await page.locator("aside").evaluate((aside) => {
      aside.scrollTo(0, 0);
      return aside.scrollHeight - aside.clientHeight;
    });
    assert(!(await inside(last)));
    // Only the wheel moves the sidebar here, as the owner would. No further than
    // its end, or macOS also bounces the page.
    await page.mouse.move(20, 200);
    await page.mouse.wheel(0, hidden);
    await page.waitForFunction(() => {
      const aside = document.querySelector("aside");
      return aside.scrollTop + aside.clientHeight >= aside.scrollHeight - 1;
    });
    assert(await inside(last));
    await last.click();
    await title("Updates").waitFor();
    await shot("low-" + width);
  }
});

// On the Mac, a page says what it waits for and what it could not read.
await prove(async ({ page, base, map, button, shot }) => {
  await answerOverview(page);
  const held = Promise.withResolvers();
  const hold = (path) =>
    page.route(path, async (route) => {
      await held.promise;
      return route.abort();
    });
  await hold("**/api/devices");
  await hold("**/api/update");
  await page.goto(base + "/#devices");
  await map.getByText("Reading the paired devices").waitFor();
  await button("Updates").click();
  await map.getByText("Reading the version").waitFor();
  held.resolve();
  await map.getByRole("alert").getByText("Cannot read the version").waitFor();
  await shot("updates-failed");
  await button("Devices").click();
  // The page first asks a few more times.
  await map
    .getByRole("alert")
    .getByText("Cannot read the paired devices")
    .waitFor({ timeout: 15000 });
  await shot("devices-failed");
  const pairedAt = new Date().toISOString();
  await page.route("**/api/devices", (route) =>
    route.fulfill({
      json: {
        origin: "https://ducky.example.com",
        devices: [{ id: crypto.randomUUID(), name: "iPhone", pairedAt }],
      },
    }),
  );
  await map
    .getByRole("heading", { name: "Paired devices 1" })
    .waitFor({ timeout: 15000 });
  await button("Remove iPhone").waitFor();
  await button("Pair a device").waitFor();
  assert.equal(await map.getByText("Notifications").count(), 0);
  await shot("devices-paired");
});
