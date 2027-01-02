import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defaultFormat } from "../shared/designs.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type farWorld } from "./computers/world.fixture.ts";
import { file, plan } from "./designs.fixture.ts";
import { uuid } from "./workflows.fixture.ts";

type Far = Awaited<ReturnType<typeof farWorld>>;

// A design whose designer worked on the other computer and ended.
export async function designed(f: Far) {
  const designer: Bot = {
    ...f.w.bots[0],
    ...{ id: uuid(7), name: "Bot 7", kind: "architect", instructions: "Draw." },
  };
  const saved = await f.w.post("bots", { type: "save", bots: [designer] });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const { workflow: _, ...request } = f.onIt({
    profile: "architect",
    design: { kind: "write", format: defaultFormat },
    bot: { id: designer.id, instructions: designer.instructions },
  });
  const build = f.onIt({ design: { kind: "follow" } });
  const answer = await f.w.post("designs", { type: "start", request, build });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const id = request.requestId;
  const tree = f.there.path("/srv/trees/" + id);
  mkdirSync(join(tree, "specs"));
  writeFileSync(join(tree, file), plan());
  f.w.pass(1);
  f.set("far-" + id, { status: "done" });
  const shown = async () =>
    (await f.w.read()).designs!.find((d) => d.id === id)!.state;
  return { id, shown, tree };
}
