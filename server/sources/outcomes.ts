import { z } from "zod";
import { remember, type Cached } from "./cache.ts";
import { matchesRepo, validRepository } from "./github.ts";
import { type Read } from "./run.ts";

const pull = z.object({
  number: z.int(),
  url: z.string(),
  state: z.enum(["OPEN", "CLOSED", "MERGED"]),
  closedAt: z.string().nullish(),
  isCrossRepository: z.boolean(),
});

export type Outcome = z.infer<typeof pull>;

const fields = "number url state closedAt isCrossRepository";

const size = 40;

// Shorter than the time between two refreshes, so each one sees a merge.
const openSeconds = 10;

// Only a merge is final. A closed one can open again.
const mergedSeconds = 300;

const answered = z.object({
  data: z.object({
    repository: z.record(
      z.string(),
      z.union([
        z.object({ nodes: z.array(pull) }).transform((list) => list.nodes),
        pull.transform((one) => [one]),
        // No pull request has this number.
        z.null().transform(() => []),
      ]),
    ),
  }),
});

const notFound = z.object({
  errors: z.array(
    z.object({
      type: z.literal("NOT_FOUND"),
      path: z.tuple([z.literal("repository"), z.string()]),
    }),
  ),
});

// gh fails when one number does not exist, but still prints the rest.
function partial(error: unknown): unknown {
  const { stdout } = error as { stdout?: unknown };
  if (typeof stdout !== "string") throw error;
  const answer: unknown = JSON.parse(stdout);
  if (!notFound.safeParse(answer).success) throw error;
  return answer;
}

// The pull requests from a branch, or the one with a number, also when they are
// merged or closed.
export function createOutcomes(read: Read) {
  const known = new Map<string, Cached<Outcome[]>>();
  async function ask(repository: string, wanted: (string | number)[]) {
    const [owner, name] = repository.split("/");
    const parts = wanted.map((item, i) =>
      typeof item === "number"
        ? `p${i}: pullRequest(number: ${item}) { ${fields} }`
        : `p${i}: pullRequests(headRefName: ${JSON.stringify(item)}, first: 10, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { ${fields} } }`,
    );
    return answered.parse(
      await read("gh", [
        ...["api", "graphql", "-f", "owner=" + owner, "-f", "name=" + name],
        "-f",
        `query=query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${parts.join(" ")} } }`,
      ]).catch(partial),
    ).data.repository;
  }
  function load(repository: string, wanted: (string | number)[]) {
    for (let i = 0; i < wanted.length; i += size) {
      const batch = wanted.slice(i, i + size);
      const answer = ask(repository, batch);
      batch.forEach((item, n) => {
        const value = answer.then((rows) => {
          const found = rows["p" + n];
          // GitHub answers with the new name of a repository that was renamed.
          if (!found?.every((p) => matchesRepo(p, repository)))
            throw Error("Incomplete answer");
          // Branch names repeat in forks.
          return found.filter(
            (p) => typeof item === "number" || !p.isCrossRepository,
          );
        });
        const entry = remember(value, openSeconds);
        value.then(
          (list) => {
            if (list.length && list.every((p) => p.state === "MERGED"))
              entry.expires = Date.now() + mergedSeconds * 1000;
          },
          () => {},
        );
        known.set(repository + " " + item, entry);
      });
    }
  }
  return function readOutcomes(
    repository: string,
    wanted: (string | number)[],
  ): Map<string | number, Promise<Outcome[]>> {
    const now = Date.now();
    for (const [key, entry] of known)
      if (entry.expires <= now) known.delete(key);
    const items = [...new Set(wanted)];
    if (!validRepository(repository))
      return new Map(
        items.map((item) => [
          item,
          Promise.reject(Error("Invalid repository")),
        ]),
      );
    load(
      repository,
      items.filter((item) => !known.has(repository + " " + item)),
    );
    return new Map(
      items.map((item) => [item, known.get(repository + " " + item)!.value]),
    );
  };
}
