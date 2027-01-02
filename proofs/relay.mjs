import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later, pairedDevice } from "./lib/page.mjs";
import { answerOverview } from "./lib/server.mjs";
import { areaViewsOf } from "./lib/views.mjs";

const areaOf = ({ page, map }) =>
  map.locator("section").filter({
    has: page.getByRole("heading", { name: "Relay", exact: true }),
  });

// The demo: a relay that answers, with two computers.
await proveDemo(async (demo) => {
  const { button } = demo;
  const views = areaViewsOf(demo);
  const area = areaOf(demo);
  await button("Settings").click();
  await area.getByText("https://relay.example.com").waitFor();
  await area.getByText(/^Answers · since 3h ago$/).waitFor();
  const row = (name) => area.getByRole("listitem").filter({ hasText: name });
  await row("Studio Tower").getByText("Runs agents · Here now").waitFor();
  await row("Laptop").getByText("Uses Ducky · Last there 2h ago").waitFor();
  assert.equal(
    await row("Laptop").getByText("New", { exact: true }).count(),
    1,
  );
  assert.equal(
    await row("Studio Tower").getByText("New", { exact: true }).count(),
    0,
  );
  await views("ready", area);
  await button("Remove Laptop").click();
  await row("Laptop").waitFor({ state: "detached" });
  await area.getByRole("button", { name: "Turn off" }).click();
  await area.getByText("No relay. Your computers reach Ducky").waitFor();
  await row("Studio Tower").waitFor();
  await views("off", area);
  // Only an origin is an address.
  const use = area.getByRole("button", { name: "Use this relay" });
  assert(await use.isDisabled());
  const field = area.getByLabel("Address of the relay");
  await field.fill("http://relay.example.com");
  await use.click();
  await area.getByText(/must look like https:/).waitFor();
  await field.fill("https://relay.example.com/");
  await use.click();
  await area.getByText(/^Answers/).waitFor();
});

// The other states, with answers of its own.
await prove(async (demo) => {
  const { page, base, button } = demo;
  const views = areaViewsOf(demo);
  const area = areaOf(demo);
  await answerOverview(page);
  const allow = "RELAY_ALLOW=" + "a".repeat(43);
  const url = "https://relay.example.com";
  let answer = { allow, state: "off", pairings: [] };
  const posts = [];
  let refusal;
  await page.route(/\/api\/page\/(use-)?relay$/, (route) => {
    if (route.request().method() !== "POST")
      return route.fulfill({ json: answer });
    posts.push(route.request().postDataJSON());
    answer = { ...answer, url, state: "connecting" };
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/page/remove-from-relay", (route) => {
    posts.push(route.request().postDataJSON());
    return route.fulfill(refusal);
  });
  await page.addInitScript(() => {
    navigator.clipboard.writeText = async (text) => {
      window.copied = text;
    };
  });
  await page.goto(base + "/#settings");
  await area.getByLabel("Address of the relay").fill(url);
  await area.getByRole("button", { name: "Use this relay" }).click();
  await area.getByText("Connecting…").waitFor();
  assert.deepEqual(posts, [{ url }]);
  await area.getByText("No paired computers.").waitFor();

  const since = new Date(Date.now() - 600_000).toISOString();
  const helps = {
    unreachable: /Check that the relay runs/,
    certificate: /certificate of its web server/,
    full: /web server answers, but not the relay/,
    other: /forwards WebSocket/,
    refused: /does not know this Ducky/,
  };
  const pairing = {
    ...{ id: "a".repeat(22), kind: "run", isHere: false },
    // As long as a name can be.
    name: "Studio of the workshop on the first floor".slice(0, 40),
    pairedAt: new Date().toISOString(),
  };
  for (const [reason, help] of Object.entries(helps)) {
    const pairings = [pairing];
    answer = { ...answer, state: "away", since, reason, pairings };
    await later(area.getByText(help), { within: 10_000 });
    await area.getByText(/^Does not answer · since 1\dm ago$/).waitFor();
    assert.equal(
      await area.getByText(allow).count(),
      reason === "refused" ? 1 : 0,
    );
  }
  await area.getByText("Runs agents · Never there yet").waitFor();
  await area.getByText("New", { exact: true }).waitFor();
  // At 390 px, the long name leaves **New** in its row.
  await page.setViewportSize({ width: 390, height: 844 });
  assert(
    await area.getByText("New", { exact: true }).evaluate((mark) => {
      const place = mark.getBoundingClientRect();
      const row = mark.parentElement.getBoundingClientRect();
      return place.right <= row.right + 1 && place.bottom <= row.bottom + 1;
    }),
  );
  await views("refused", area);
  await button("Copy the line").click();
  await page.getByText("The line for the relay is copied.").waitFor();
  assert.equal(await page.evaluate(() => window.copied), allow);

  const error = "This computer is refused now, but Ducky could not save it.";
  refusal = { status: 500, json: { error } };
  await button("Remove " + pairing.name).click();
  await area.getByText(error).waitFor();
  assert.deepEqual(posts.at(-1), { id: pairing.id });

  answer = { allow, state: "unreadable", pairings: [] };
  await later(area.getByText(/cannot read its file of the relay/), {
    within: 10_000,
  });
  assert.equal(await area.getByRole("textbox").count(), 0);
  await views("unreadable", area);
  // Nothing changes there by itself, so the page stops asking.
  let asked = 0;
  page.on("request", ({ url }) => {
    if (url().endsWith("/api/page/relay")) asked++;
  });
  await page.waitForTimeout(6_000);
  assert.equal(asked, 0);
});

// A paired phone asks nothing about it.
await prove(async (demo) => {
  const { page, base, narrow } = demo;
  await answerOverview(page);
  const asked = [];
  await page.route("**/api/page/relay", (route) => {
    asked.push(route.request().url());
    return route.abort();
  });
  await narrow();
  await page.goto((await pairedDevice(page, base)) + "/#settings");
  const area = areaOf(demo);
  await area.getByText("only in Ducky on your Mac").waitFor();
  await areaViewsOf(demo)("phone", area);
  assert.deepEqual(asked, []);
});
