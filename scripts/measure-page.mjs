// Times the built page in Chrome with the saved answers of a large Ducky. Build the page first.
// `node --import tsx scripts/measure-state.ts --save <folder>`, then
// `node --import tsx scripts/measure-page.mjs <folder>`
import { readFileSync, readdirSync, statSync } from "node:fs";
import { loadavg } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { serveApp } from "../proofs/lib/app.mjs";

const rounds = 15;
const folder = process.argv[2];
const read = (name) => readFileSync(join(folder, name), "utf8");
const [snapshot, project] = [read("snapshot.json"), read("project.json")];
const { projects, tasks } = JSON.parse(project);
const [{ id }] = projects;
const { title } = tasks.find((t) => !t.linkedOnly && !t.completed);

const assets = fileURLToPath(new URL("../dist/assets/", import.meta.url));
const scriptBytes = readdirSync(assets)
  .filter((name) => name.endsWith(".js"))
  .reduce((sum, name) => sum + statSync(join(assets, name)).size, 0);

const spread = (all) => {
  const sorted = all.map(Math.round).sort((a, b) => a - b);
  return { median: sorted[rounds >> 1], from: sorted[0], to: sorted.at(-1) };
};

const { base, close } = await serveApp();
const browser = await chromium.launch({ channel: "chrome" });
const [count, opened] = [[], []];
try {
  // The first round only fills the caches of Chrome.
  for (let round = -1; round < rounds; round++) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    await page.route("**/api/**", (route) => {
      const { pathname } = new URL(route.request().url());
      const body =
        pathname === "/api/page/overview"
          ? snapshot
          : pathname === "/api/page/project"
            ? project
            : undefined;
      return body
        ? route.fulfill({ contentType: "application/json", body })
        : route.abort();
    });
    // Both times come from the clock of the page, so the driver adds nothing to them.
    // From the start of the navigation, or from the change of the address.
    const shown = (selector, says, address) =>
      page.evaluate(
        ([selector, says, address]) =>
          new Promise((resolve, reject) => {
            const start = address ? performance.now() : 0;
            if (address) location.hash = address;
            const look = () => {
              const text = document.querySelector(selector)?.textContent;
              if (text?.includes(says)) resolve(performance.now() - start);
              else if (performance.now() - start > 5000)
                reject(Error(`"${says}" does not show in ${selector}.`));
              else requestAnimationFrame(look);
            };
            look();
          }),
        [selector, says, address],
      );
    await page.goto(base, { waitUntil: "commit" });
    const first = await shown(".needs h2 code", "");
    const second = await shown("main", title, `#projects/${id}/tasks`);
    if (round >= 0) {
      count.push(first);
      opened.push(second);
    }
    await page.close();
  }
} finally {
  await browser.close();
  await close();
}
console.log(
  JSON.stringify({
    ...{ load: +loadavg()[0].toFixed(1), scriptBytes },
    ...{ needsShownMs: spread(count), projectOpenMs: spread(opened) },
  }),
);
