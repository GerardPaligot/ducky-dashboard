import { z } from "zod";
import { matchesRepo, validRepository } from "./github.ts";
import { type Read } from "./run.ts";

const state = z.enum(["MERGED", "CLOSED", "OPEN"]);

type State = z.infer<typeof state>;

// `base` is a branch name. `commit` is what the merge added to it.
type Merge = { title: string; state: State; base: string; commit?: string };

export function createMerges(read: Read) {
  async function readPRState(url: string): Promise<State> {
    const row = z
      .object({ state })
      .parse(await read("gh", ["pr", "view", url, "--json", "state"]));
    return row.state;
  }
  // Never cached, because a planned agent starts on this answer.
  async function readMerge(repository: string, number: number): Promise<Merge> {
    if (!validRepository(repository)) throw Error("Invalid repository");
    const row = z
      .object({
        number: z.int(),
        url: z.string(),
        title: z.string(),
        state,
        baseRefName: z.string(),
        mergeCommit: z
          .object({ oid: z.string().regex(/^[a-f0-9]{40}$/) })
          .nullish(),
      })
      .parse(
        await read("gh", [
          "pr",
          "view",
          String(number),
          "--repo",
          repository,
          "--json",
          "number,url,title,state,baseRefName,mergeCommit",
        ]),
      );
    if (!matchesRepo(row, repository) || row.number !== number)
      throw Error("Another repository answered");
    return {
      title: row.title,
      state: row.state,
      base: row.baseRefName,
      commit: row.mergeCommit?.oid,
    };
  }
  return { readPRState, readMerge };
}
