import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { serveApp, showFailure } from "./app.mjs";

const { base, close } = await serveApp();
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.origin === base && !url.pathname.startsWith("/api/")
      ? route.continue()
      : route.abort();
  });
  await page.goto(base + "/?demo");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Attention", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  const board = page.locator(".board");
  const count = (name) =>
    dialog.getByRole("button", { name, exact: true }).count();
  await board
    .getByRole("button")
    .filter({ hasText: "Finished · Unread" })
    .filter({ hasText: "Review tab restoration" })
    .click();
  assert.equal(await count("New agent"), 1);
  assert.equal(await count("Reuse agent"), 1);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await board
    .getByRole("button")
    .filter({ hasText: "#8431" })
    .filter({ hasText: "CI failed" })
    .click();
  assert.equal(await count("New agent"), 1);
  assert.equal(await count("Reuse agent"), 1);
  await dialog.getByRole("button", { name: "New agent", exact: true }).click();
  await dialog.locator("summary").click();
  const prompt = await dialog.locator("details pre").innerText();
  assert.match(prompt, /Evaluate PR feedback/);
  assert.match(prompt, /push to the PR branch/);
  assert.doesNotMatch(prompt, /Implement the task/);
  console.log(
    "global attention offers New/Reuse agent and the review-fixer prompt",
  );
  throw Error("deliberate");
} catch (error) {
  await showFailure(browser, "attention");
  throw error;
} finally {
  await browser.close();
  await close();
}
