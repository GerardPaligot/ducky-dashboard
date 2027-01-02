import assert from "node:assert/strict";
import { noteIn } from "./lib/clicks.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later, pairedDevice } from "./lib/page.mjs";
import { answerOverview } from "./lib/server.mjs";

const names = ["Agents", "Teams", "Devices", "Settings", "Updates"];

// Whether all of it is on screen.
const inside = (target) =>
  target.evaluate((el) => {
    const { top, left, bottom, right } = el.getBoundingClientRect();
    return (
      top >= 0 && left >= 0 && bottom <= innerHeight && right <= innerWidth
    );
  });

// A project that leaves Ducky takes its agents and runs with it.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, unread, shot, runOutside } = demo;
  const { pickFolder, remove } = demo;
  const start = button("Start an agent");
  const agents = map.locator("section").filter({
    has: page.getByRole("heading", { name: /^Agents/ }),
  });
  const removed = async (name) => {
    await button("Projects").click();
    await remove(name);
    await button("Confirm removal").click();
    await dialog.waitFor({ state: "hidden" });
  };
  await runOutside();
  await page.getByRole("textbox").fill("Review new settings");
  await button("Start run").click();
  await agents.getByText("Write the code", { exact: true }).waitFor();
  const notice = page.getByText("Demo · Run started");
  await notice.waitFor();
  await later(notice, { state: "hidden" });

  await removed("Browser");
  await button("Overview").click();
  await agents.getByText("Search while typing").waitFor();
  assert.equal(
    await page.getByText("Write the code", { exact: true }).count(),
    0,
  );
  assert.equal(
    await page.getByText("Fix native input focus… · Reviewer").count(),
    0,
  );

  // Without a project, there is nothing to follow.
  await removed("notes");
  await removed("recipes");
  await removed("plants");
  await removed("songs");
  await removed("letters");
  await removed("poems");
  await removed("invoices");
  await removed("clock");
  await removed("lighthouse");
  await removed("Kites");
  await removed("Journal");
  await removed("Sketches");
  await map.getByText("There is no project in Ducky.").waitFor();
  await button("Overview").click();
  await map.getByText("No agents to display.").waitFor();
  await shot("no-project");
  await map.getByRole("button", { name: /^Add a project Choose/ }).click();
  await pickFolder("android");
  await dialog
    .getByText("Comes back when you add the project")
    .first()
    .waitFor();
  await button("Add").click();
  await map.getByText("Browser", { exact: true }).click();
  await unread.getByText("Fix native input focus… · Reviewer").waitFor();
  // An agent can start without a project again.
  await button("Pull requests").click();
  await map.locator(".pull").filter({ hasText: "#8421" }).click();
  assert(await start.isEnabled());
});

// Each subject has its page and its address, on a computer and on a phone.
await proveDemo(async (demo) => {
  const { page, base, map, nav, button, shot, narrow, wide, fits } = demo;
  const title = (name) =>
    map.getByRole("heading", { level: 1, name, exact: true });
  const content = {
    Agents: map.getByLabel("Default orchestrator"),
    Teams: map.getByText("changes only the projects that follow it"),
    Devices: map.getByText("has no address for other devices yet"),
    Settings: map.getByLabel("Agents at the same time").first(),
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

  for (const name of names) {
    const address = "#" + name.toLowerCase().replaceAll(" ", "-");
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

  // The address of a page that is gone.
  await button("Agents").click();
  await page.goto(base + "/?demo#local-projects");
  await title("Projects").waitFor();
  await page.reload();
  await title("Projects").waitFor();
  // The only team of before is one of the teams now.
  await page.goto(base + "/?demo#my-team");
  await title("My team").waitFor();
  await page.reload();
  await title("My team").waitFor();
  assert.equal(await button("Teams").getAttribute("aria-current"), "page");
  // A team that is gone, or that nobody knows.
  await page.goto(base + "/?demo#teams/unknown");
  await title("Teams").waitFor();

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
  await later(map.getByText("Up to date"), { within: 10000 });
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
  const asked = [];
  const hold = (path) =>
    page.route(path, async (route) => {
      asked.push(path);
      await held.promise;
      return route.abort();
    });
  await hold("**/api/page/devices");
  await hold("**/api/page/update");
  await page.goto(base + "/#devices");
  await map.getByText("Reading the paired devices").waitFor();
  await button("Updates").click();
  await map.getByText("Reading the version").waitFor();
  held.resolve();
  await map.getByRole("alert").getByText("Cannot read the version").waitFor();
  await shot("updates-failed");
  asked.length = 0;
  await button("Devices").click();
  await later(
    map.getByRole("alert").getByText("Cannot read the paired devices"),
    { within: 15000 },
  );
  // The page first asks a few more times.
  assert(asked.length >= 4, "It asked only " + asked.length + " times.");
  await shot("devices-failed");
  const pairedAt = new Date().toISOString();
  await page.route("**/api/page/devices", (route) =>
    route.fulfill({
      json: {
        origin: "https://ducky.example.com",
        devices: [{ id: crypto.randomUUID(), name: "iPhone", pairedAt }],
      },
    }),
  );
  await later(map.getByRole("heading", { name: "Paired devices 1" }), {
    within: 15000,
  });
  await button("Remove iPhone").waitFor();
  await button("Pair a device").waitFor();
  assert.equal(await map.getByText("Notifications").count(), 0);
  await shot("devices-paired");
});

// A box of the notifications changes at once, and stays usable while Ducky saves it.
await prove(async ({ page, base, map, shot }) => {
  const synthetic = await answerOverview(page);
  synthetic.errors = {};
  // This browser has a subscription already.
  await page.addInitScript(() => {
    const subscription = {
      endpoint: "https://push.test/1",
      toJSON: () => ({}),
    };
    const pushManager = { getSubscription: async () => subscription };
    Object.defineProperty(navigator, "serviceWorker", {
      value: {
        getRegistration: async () => ({ pushManager }),
        register: async () => {},
        addEventListener() {},
        removeEventListener() {},
        startMessages() {},
        ready: Promise.resolve({ pushManager }),
      },
    });
    Notification.requestPermission = async () => "granted";
  });
  let choices = { agents: true, prs: true, titles: false };
  const posts = [];
  const waiting = [];
  await page.route("**/api/page/devices", (route) =>
    route.fulfill({ json: { devices: [] } }),
  );
  await page.route(/\/api\/page\/(change-)?notifications$/, async (route) => {
    const request = route.request();
    if (request.method() !== "POST")
      return route.fulfill({ json: { key: "AAAA", choices } });
    posts.push(request.postDataJSON().choices);
    const { promise, resolve } = Promise.withResolvers();
    waiting.push(resolve);
    return route.fulfill(await promise);
  });
  // Only a paired device has them.
  await page.goto((await pairedDevice(page, base)) + "/#devices");
  const box = (name) => map.getByRole("checkbox", { name });
  await box(/^Agents/).waitFor();
  assert(await box(/^Agents/).isChecked());
  const until = async (count) => {
    for (let left = 200; left && waiting.length < count; left--)
      await page.waitForTimeout(20);
  };
  await box(/^Agents/).uncheck();
  assert(await box(/^Agents/).isEnabled());
  await box(/^Show titles/).check();
  // The second one waits for the first one, and has both.
  await until(1);
  assert.deepEqual(posts, [{ agents: false, prs: true, titles: false }]);
  await shot("notifications-held");
  choices = posts[0];
  waiting[0]({ json: { ok: true } });
  await until(2);
  assert.deepEqual(posts[1], { agents: false, prs: true, titles: true });
  assert(await box(/^Show titles/).isChecked());
  waiting[1]({ status: 409, json: { error: "This device was removed." } });
  await noteIn(map).getByText("This device was removed.").waitFor();
  assert.equal(await box(/^Show titles/).isChecked(), false);
  assert.equal(await box(/^Agents/).isChecked(), false);
  await shot("notifications-refused");
});
