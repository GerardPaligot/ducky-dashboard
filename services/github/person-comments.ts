import { z } from "zod";
import { type Read } from "../../server/sources/run.ts";
import { isRepository } from "./index.ts";

// The review comments that a person wrote. What an agent writes ends with 🤖, also with the
// account of the owner.

const row = z.object({
  id: z.number(),
  user: z.object({ type: z.string() }).nullable(),
  body: z.string(),
});

const pageSize = 100;

// Longer lists are rare. A comment after them only counts as one that nobody can check.
const mostPages = 10;

// The IDs of those of one pull request. The text never leaves this file.
export async function readPersonComments(
  read: Read,
  repository: string,
  number: number,
): Promise<number[]> {
  if (!isRepository(repository)) throw Error("Invalid GitHub repository");
  const found: number[] = [];
  for (let page = 1; page <= mostPages; page++) {
    const rows = z
      .array(row)
      .parse(
        await read("gh", [
          "api",
          `repos/${repository}/pulls/${number}/comments?per_page=${pageSize}&page=${page}`,
        ]),
      );
    for (const { body, id, user } of rows)
      if (user && user.type !== "Bot" && !body.trim().endsWith("🤖"))
        found.push(id);
    if (rows.length < pageSize) break;
  }
  return found;
}
