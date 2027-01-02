import { bot } from "./bots.mjs";
import { answerProject } from "./server.mjs";

// A page outside the demo whose task waits for the owner after this final check. A proof
// can change `run`, and what the server answers.
export async function answerCheck({ page, base }, more) {
  const { projectId, scoped, synthetic } = await answerProject(page);
  // An agent with something to read would come first in the card.
  synthetic.agents = [];
  scoped.agents = [];
  const [builder] = synthetic.bots;
  const { sourceId } = builder;
  const boss = bot(sourceId, "Boss", { kind: "chief" });
  synthetic.bots.push(boss);
  const [id, check] = [crypto.randomUUID(), crypto.randomUUID()];
  const at = new Date().toISOString();
  const { url } = scoped.prs[0];
  const run = {
    ...{ id, projectId, taskId: "123", title: "Example task", createdAt: at },
    ...{ pull: { number: 42, url }, state: { kind: "ready", at, open: 0 } },
    botId: builder.id,
    steps: [
      { id: "code", by: builder.id, requestId: id },
      { id: "final", by: boss.id, requestId: check },
    ],
    checks: [
      {
        ...{ requestId: check, head: "c".repeat(40), base: "main", at },
        ...{ events: [], ...more },
      },
    ],
  };
  const workflows = {
    saved: [{ sourceId, on: true, openPR: true, final: boss.id }],
    merging: [{ sourceId, by: "lead", since: at, guarded: [] }],
    runs: [run],
  };
  Object.assign(synthetic, { workflows });
  Object.assign(scoped, { workflows });
  const posts = [];
  const server = { answer: (route) => route.fulfill({ json: { ok: true } }) };
  await page.route("**/api/page/change-workflow", (route) => {
    posts.push(route.request().postDataJSON());
    return server.answer(route);
  });
  const address = `${base}/#projects/${projectId}/tasks/123`;
  await page.goto(address);
  const [project] = scoped.projects;
  return { address, at, check, id, posts, project, run, server, workflows };
}
