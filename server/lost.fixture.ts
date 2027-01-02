// A Ducky that stops before it saves how a code ended.
import assert from "node:assert/strict";
import { type terminal } from "../command/flow.fixture.ts";
import { type World } from "./workflows.fixture.ts";

export const cut = (w: Pick<World, "sql">) =>
  w.sql(
    "UPDATE confirmations SET state='taken', record=json_remove(json_set(record,'$.state','taken'),'$.outcome','$.endedAt')",
  );

type Act = ReturnType<typeof terminal>["act"];

// Does an action with its code. Then the answer is lost, and the same code still says what
// happened.
export const known =
  (w: Pick<World, "sql">) =>
  async (act: Act, ...args: string[]) => {
    const asked = await act(...args, "--json");
    assert.equal(asked.code, 0, asked.text);
    const { code, shown } = JSON.parse(asked.text);
    const confirm = () => act(...args, "--json", "--confirm", code);
    const done = await confirm();
    assert.equal(done.code, 0, done.text);
    cut(w);
    assert.deepEqual(await confirm(), done, args.join(" "));
    return { shown, result: JSON.parse(done.text) };
  };
