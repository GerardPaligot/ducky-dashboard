import { z } from "zod";
import { type PersonComment } from "../../server/sources/roles.ts";
import { type Read } from "../../server/sources/run.ts";
import { ofTeam } from "../../shared/outside.ts";
import { isRepository, standingOf } from "./index.ts";

// The review comments that a person of the project wrote. What an agent writes ends with 🤖,
// also with the account of the owner. `personComments` in `index.ts` has the same conditions.

const row = z.object({
  id: z.number(),
  user: z.object({ login: z.string(), type: z.string() }).nullable(),
  author_association: z.string(),
  body: z.string(),
});

const pageSize = 100;

// Longer lists are rare. A comment after them only counts as one that nobody can check.
const mostPages = 10;

// Those of one pull request, with their author. The text never leaves this file.
export async function readPersonComments(
  read: Read,
  repository: string,
  number: number,
): Promise<PersonComment[]> {
  if (!isRepository(repository)) throw Error("Invalid GitHub repository");
  const found: PersonComment[] = [];
  for (let page = 1; page <= mostPages; page++) {
    const rows = z
      .array(row)
      .parse(
        await read("gh", [
          "api",
          `repos/${repository}/pulls/${number}/comments?per_page=${pageSize}&page=${page}`,
        ]),
      );
    for (const { author_association: role, body, id, user } of rows)
      if (
        user &&
        ofTeam(standingOf({ association: role, author: user })) &&
        !body.trim().endsWith("🤖")
      )
        found.push({ id, login: user.login });
    if (rows.length < pageSize) break;
  }
  return found;
}
