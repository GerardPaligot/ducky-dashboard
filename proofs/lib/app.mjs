import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { diskHere } from "../../server/computers/disk.ts";
import { realGit } from "../../server/git.ts";
import { createDucky } from "../../server/server.ts";
import { createSources } from "../../server/sources/sources.ts";

// Sources where every read fails, and no command starts.
export const noSources = () =>
  createSources(() => Promise.reject(Error("A proof has no source.")), realGit);

// Serves the built page with no data source, on a free port.
export async function serveApp() {
  const server = createDucky({
    ...noSources(),
    ...{ disk: diskHere, git: realGit, orchestrators: [] },
  }).local.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    base: "http://127.0.0.1:" + server.address().port,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

// Saves each open page as it was when the proof failed.
export async function showFailure(browser, name) {
  const pages = browser.contexts().flatMap((context) => context.pages());
  for (const [index, page] of pages.entries()) {
    const file = `../output/failed-${name}-${index + 1}.png`;
    const path = fileURLToPath(new URL(file, import.meta.url));
    try {
      await page.screenshot({ path });
      console.error("Screenshot of the failure: " + path);
    } catch {
      console.error("The failed page could not be saved.");
    }
  }
}
