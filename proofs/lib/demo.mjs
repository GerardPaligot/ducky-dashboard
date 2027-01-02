import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { serveApp, showFailure } from "./app.mjs";
import { computer, tools } from "./page.mjs";
import { answerPrompts } from "./prompts.mjs";

// Proofs run at the same time, so each saves its pictures in a folder with its name.
const topic = basename(process.argv[1], ".mjs");
const folder = fileURLToPath(new URL("../output/" + topic, import.meta.url));

// Runs a proof in Chrome on the built page. A request gets no answer, except from the
// routes that the proof adds.
export async function prove(run) {
  await mkdir(folder, { recursive: true });
  const { base, close } = await serveApp();
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ viewport: computer });
    page.setDefaultTimeout(5000);
    // Time still passes, and a proof can also move it.
    await page.clock.install();
    const failures = [];
    page.on("pageerror", (e) => failures.push(e.message));
    const requests = [];
    await answerPrompts(page);
    await page.route("**/api/**", (route) => {
      requests.push(route.request().url());
      return route.abort();
    });
    const shot = (name) =>
      page.screenshot({ path: folder + "/" + name + ".png" });
    await run({ ...tools(page), base, requests, shot });
    assert.deepEqual(failures, []);
  } catch (error) {
    await showFailure(browser, topic);
    throw error;
  } finally {
    await browser.close();
    await close();
  }
}

// Runs a proof in the demo, which must work without a single request.
export const proveDemo = (run) =>
  prove(async (demo) => {
    const { page, base, dialog, button, newAgent, openMore, requests } = demo;
    await page.goto(base + "/?demo");
    await page.evaluate(() => document.fonts.ready);
    const pickFolder = (name) =>
      dialog
        .getByRole("button", { name: new RegExp(`^${name} Git repository`) })
        .click();
    // Links more tasks to the project whose folder has this name.
    const addProject = async (tracker, folder = "android") => {
      await button("Add project").click();
      await pickFolder(folder);
      await dialog.getByLabel(tracker, { exact: true }).check();
    };
    // With a scene, the demo begins in a later state.
    const visit = async (hash, scene = "") => {
      await page.goto("about:blank");
      await page.goto(`${base}/?demo${scene && "=" + scene}#${hash}`);
    };
    // The form of one more agent for the task on screen.
    const another = async () => {
      await openMore();
      await newAgent.click();
    };
    await run({ ...demo, addProject, another, pickFolder, visit });
    assert.deepEqual(requests, []);
  });
