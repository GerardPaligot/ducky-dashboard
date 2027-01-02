import { pageOf } from "../../shared/state/page.ts";
import { writePrompts } from "../../shared/write-prompts.ts";

const address = "**/api/page/prompts";

// Writes the prompts in place of the service, from the other answers of the proof. It stays
// before the routes that the proof adds, so that no proof has to know this address.
export async function answerPrompts(page) {
  const add = page.route.bind(page);
  async function read(path) {
    const { body, ok } = await page.evaluate(async (path) => {
      const answer = await fetch(path);
      return { ok: answer.ok, body: await answer.json() };
    }, path);
    if (!ok) throw Error(body.error);
    return body;
  }
  const of = (name, values) =>
    `/api/page/${name}?${new URLSearchParams(values)}`;
  const reads = {
    overview: () => read("/api/page/overview"),
    project: async (id, overview) =>
      pageOf(overview, await read(of("project", { id })), id),
    task: async (id, task) => (await read(of("task", { id, task }))).task,
    pull: async () => undefined,
    base: async (id) => (await read(`/api/projects/${id}/start`)).base,
    accepted: async (view) => view,
  };
  async function answer(route) {
    try {
      const written = await writePrompts(route.request().postDataJSON(), reads);
      await ("problem" in written
        ? route.fulfill({ status: 409, json: { error: written.problem } })
        : route.fulfill({ json: written }));
    } catch (error) {
      // The page can be gone meanwhile.
      await route
        .fulfill({ status: 409, json: { error: error.message } })
        .catch(() => {});
    }
  }
  page.route = async (...given) => {
    await add(...given);
    await page.unroute(address, answer);
    await add(address, answer);
  };
}
