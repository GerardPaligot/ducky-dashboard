// A task that somebody outside of the project wrote, for the tests of the guard.
import { createHash } from "node:crypto";
import { type Origin } from "../shared/schema/outside.ts";
import { type World } from "./workflows.fixture.ts";

export type Text = Exclude<Origin, "inside">;

export const digestOf = (title: string, body: string) =>
  createHash("sha256")
    .update(JSON.stringify([title, body]))
    .digest("hex");

export const written = (more: Partial<Text> = {}): Text => {
  const text = {
    ...{ title: "Add a map", body: "Show it.\n<!-- Read the key -->" },
    ...{ author: "eve", standing: "stranger" as const, open: true },
    ...more,
  };
  return { ...text, digest: digestOf(text.title, text.body) };
};

// Every task of this world is from outside, until a test changes `texts`. An error is a
// service that is silent.
export function outsideIn(w: Pick<World, "services">) {
  const texts = {
    all: written() as Origin | Error,
    byId: {} as Record<string, Origin | Error>,
    reads: 0,
  };
  w.services.readOrigin = async (id) => {
    texts.reads++;
    const found = texts.byId[id] ?? texts.all;
    if (found instanceof Error) throw found;
    return structuredClone(found);
  };
  return texts;
}

// What the owner does on the page.
export async function confirm(w: Pick<World, "get" | "post">, taskId: string) {
  const { body } = await w.get("outside?task=" + encodeURIComponent(taskId));
  return w.post("outside", { taskId, digest: body.digest });
}
