import { z } from "zod";
import { type Read } from "../../server/sources/run.ts";
import { asana, gid } from "./api.ts";

const creator = z.object({ created_by: z.object({ gid }).nullish() });

// Whether the owner wrote everything that an agent reads there. The history of a task has
// its comments, and each change of its text.
export async function wroteTask(read: Read, id: string, me: string) {
  const isOwn = (row: z.infer<typeof creator>) => row.created_by?.gid === me;
  const task = z
    .object({ data: creator.extend({ gid }) })
    .parse(
      await read(asana, [
        ...["tasks", "get", "--task", gid.parse(id)],
        ...["--opt-fields", "created_by.gid"],
      ]),
    ).data;
  if (task.gid !== id) throw Error("Another task answered");
  if (!isOwn(task)) return false;
  const history = z
    .object({ data: z.array(creator) })
    .parse(
      await read(asana, [
        ...["stories", "list", "--task", id, "--limit", "100"],
        ...["--opt-fields", "created_by.gid"],
      ]),
    ).data;
  return history.every(isOwn);
}
