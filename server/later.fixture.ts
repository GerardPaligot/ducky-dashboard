import assert from "node:assert/strict";
import { type TestContext } from "node:test";
import { type Approving as By } from "../shared/schema/checks.ts";
import {
  approving,
  type Approving,
  plan,
  question,
} from "./designs.fixture.ts";
import { pair, reminders, until, wanted } from "./reminders.fixture.ts";
import { uuid, type World } from "./workflows.fixture.ts";

type Timed = Pick<World, "observe" | "pass">;

// Time passes while Ducky looks at everything, as on a computer that stays on.
export async function goes(w: Timed, minutes: number) {
  for (let left = minutes; left > 0; left -= 9) {
    w.pass(Math.min(9, left));
    await w.observe();
  }
}

// Time passes while nobody looks, as on a computer that sleeps.
export async function sleeps(w: Timed, minutes: number) {
  w.pass(minutes);
  await w.observe();
}

export const chooseApprover = async (
  w: Pick<World, "post" | "root">,
  by: By["by"],
) => {
  const { status, body } = await w.post("workflows", {
    ...{ type: "approving", sourceId: w.root, by },
  });
  assert.equal(status, 200, JSON.stringify(body));
};

// Until the owner has less than this.
export const minutesTo = (at?: string) =>
  Math.round((Date.parse(at!) - Date.now()) / 60_000);

// A design that waits for the owner first, in the morning.
export async function waitingDesign(t: TestContext, by: By["by"] = "later") {
  const s = await approving(t);
  await chooseApprover(s, by);
  pair(s, wanted);
  until(s, 9);
  await s.start();
  s.write(plan());
  s.rest();
  await s.look();
  reminders(s);
  return s;
}

export const send = {
  ...question,
  recommend: { do: "send", message: "Keep the old rows." },
};

export const bodies = (s: Approving) => reminders(s).map(({ body }) => body);

export const ownChange = async (s: Approving, n: number, text: string) => {
  const { version } = (await s.detail()).now!;
  const { status, body } = await s.send({
    ...{ type: "change", id: s.ids.design, requestId: uuid(n) },
    ...{ version, text },
  });
  assert.equal(status, 200, JSON.stringify(body));
};
