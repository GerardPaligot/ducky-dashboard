// A workflow with every step on GitHub, followed by the small look only: no check of each
// minute runs unless a test calls it.
import { type TestContext } from "node:test";
import { checkers, mergeable, reportOf, sendsReport } from "./final.fixture.ts";
import { pushes } from "./final.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { automatic, lead, thread, uuid, world } from "./workflows.fixture.ts";

const proof = { way: "run" as const, how: "npm test", result: "One fails." };

export const finding = { number: 1, kind: "bug" as const, proof, about: "A" };

export async function followed(t: TestContext) {
  const w = await world(t, { ...automatic, review: [uuid(2)], final: lead });
  w.sql("INSERT INTO merges VALUES (?,?)", "example/app", "squash");
  const request = await w.launch();
  const [{ requestId: reviewer }] = request.workflow!.review!;
  const flow = {
    ...{ w, request, reviewer, author: w.agent(request.requestId) },
    async report(prompt: string, more = {}) {
      const commit = w.state.pull!.headRefOid;
      const answer = await sendsReport(w, prompt, reportOf(commit, more));
      if (answer.status !== 200) throw Error(JSON.stringify(answer.body));
    },
    // The bot works for some minutes, and the look sees it.
    async works() {
      w.pass(3);
      await w.glances();
    },
    ends: (agent: string) => w.set(agent, { status: "done", unread: true }),
    // Each step, with what its bot leaves. Each one ends before the next look.
    async code() {
      await flow.works();
      memory.commit(w.trees + "/" + request.requestId, "Work");
      flow.ends(flow.author);
    },
    async open() {
      await flow.works();
      w.openPull(request, mergeable);
      flow.ends(flow.author);
    },
    async review(comments = [finding]) {
      await flow.works();
      for (const { number } of comments)
        w.state.threads.push(thread(number, { number, launch: reviewer }));
      await flow.report(w.state.started[1].prompt, { findings: [finding] });
      flow.ends(w.agent(reviewer));
    },
    async fix() {
      await flow.works();
      pushes(w);
      w.state.threads[0].resolved = true;
      await flow.report(w.state.sent[1].prompt);
      flow.ends(flow.author);
    },
    checks: () => checkers(w).length,
  };
  return flow;
}
