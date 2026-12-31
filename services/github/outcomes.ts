import { timed } from "../../server/refresh-log.ts";
import { z } from "zod";
import {
  byKey,
  gathered,
  quietly,
  together,
  type Late,
} from "../../server/sources/cache.ts";
import { graphql, matchesRepo, notFoundAnswer, prTaskIds } from "./api.ts";
import { isRepository } from "./index.ts";
import { RepositoryRenamed } from "../../server/sources/problems.ts";
import { type Pace } from "../../server/sources/pace.ts";
import { type Read } from "../../server/sources/run.ts";

const pull = z
  .object({
    number: z.int(),
    title: z.string(),
    url: z.string(),
    state: z.enum(["OPEN", "CLOSED", "MERGED"]),
    closedAt: z.string().nullish(),
    isCrossRepository: z.boolean(),
    body: z.string().nullish(),
    closingIssuesReferences: z
      .object({ nodes: z.array(z.object({ url: z.string() })) })
      .nullish(),
  })
  .transform(({ body, closingIssuesReferences, ...row }) => {
    const taskIds = prTaskIds({
      body,
      closingIssuesReferences: closingIssuesReferences?.nodes,
    });
    return { ...row, taskIds: taskIds.length ? taskIds : undefined };
  });

// `taskIds` holds the tasks that the pull request names.
export type Outcome = Omit<z.infer<typeof pull>, "taskIds"> & {
  taskIds?: string[];
};

const fields =
  "number title url state closedAt isCrossRepository body closingIssuesReferences(first: 10) { nodes { url } }";

const size = 40;

// One that is open, or will be, changes sooner than one that ended. Only a merge is
// final, so a closed one is read again too.
const openSeconds = 60;
const endedSeconds = 300;

type Item = string | number;

// The open pull requests of a branch, which the refresh of the tasks at work asks for.
type Wanted = Item | { open: string };

const openOne = z.object({ url: z.string(), isCrossRepository: z.boolean() });

const answered = z.object({
  data: z.object({
    repository: z.record(
      z.string(),
      z.union([
        z.object({ nodes: z.array(pull) }).transform((list) => list.nodes),
        pull.transform((one) => [one]),
        z.object({ nodes: z.array(openOne) }).transform((list) => list.nodes),
        // No pull request has this number.
        z.null().transform(() => []),
      ]),
    ),
  }),
});

// The pull requests from a branch, or the one with a number, also when they are
// merged or closed, and the open ones of a branch. The ones that are wanted together
// share a call.
export function createOutcomes(
  read: Read,
  pace: Pick<Pace, "rest"> = { rest: () => 0 },
) {
  async function ask(repository: string, wanted: Wanted[]) {
    const parts = wanted.map((item, i) =>
      typeof item === "object"
        ? `p${i}: pullRequests(headRefName: ${JSON.stringify(item.open)}, states: OPEN, first: 10) { nodes { url isCrossRepository } }`
        : typeof item === "number"
          ? `p${i}: pullRequest(number: ${item}) { ${fields} }`
          : `p${i}: pullRequests(headRefName: ${JSON.stringify(item)}, first: 10, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { ${fields} } }`,
    );
    return answered.parse(
      await graphql(
        read,
        repository,
        `repository(owner: $owner, name: $name) { ${parts.join(" ")} }`,
        "Outcomes",
      ).catch(notFoundAnswer),
    ).data.repository;
  }
  const readItem = gathered(async (repository: string, wanted: Wanted[]) => {
    const rows = await ask(repository, wanted);
    return (item) => {
      const found = rows["p" + wanted.indexOf(item)];
      if (!found) throw Error("Incomplete answer");
      return found;
    };
  }, size);
  async function readOne(repository: string, item: Item) {
    const found: (z.infer<typeof pull> | z.infer<typeof openOne>)[] =
      await readItem(repository, item);
    const full = found.filter((p): p is z.infer<typeof pull> => "number" in p);
    if (full.length < found.length) throw Error("Incomplete answer");
    if (!full.every((p) => matchesRepo(p, repository)))
      throw new RepositoryRenamed();
    // Branch names repeat in forks.
    return full.filter((p) => typeof item === "number" || !p.isCrossRepository);
  }
  // Both caches ask with one query.
  const shared = together((key) => key.split(/[ :]/, 1)[0].toLowerCase());
  // The URLs of the open pull requests from a branch, by "repository:branch".
  const openLists = byKey(
    async (key) => {
      // Neither part can contain a colon.
      const [repository, branch] = key.split(":");
      const found = await timed("pull requests", () =>
        readItem(repository, { open: branch }),
      );
      return found.filter((p) => !p.isCrossRepository).map((p) => p.url);
    },
    60,
    undefined,
    1024,
    // A pull request that somebody opens shows as soon as those of the lists.
    (key, _, readAt) => pace.rest(key.split(":", 1)[0], readAt, "pulls"),
    shared,
  );
  const keyOf = (repository: string, item: Item) =>
    repository.toLowerCase() + " " + JSON.stringify(item);
  const known = byKey(
    (key) => {
      const [repository] = key.split(" ", 1);
      const item: Item = JSON.parse(key.slice(repository.length + 1));
      return timed("pull requests", () => readOne(repository, item));
    },
    (found) =>
      found.length && found.every((p) => p.state !== "OPEN")
        ? endedSeconds
        : openSeconds,
    undefined,
    4096,
    (key, _, readAt) => pace.rest(key.split(" ", 1)[0], readAt, "pulls"),
    shared,
  );
  // Shows an older answer while a new one is read, and tells `late` when it cannot
  // be read. "fresh" is for a decision that must not rest on an old answer.
  const readOutcomes = (
    repository: string,
    wanted: Item[],
    late: Late | "fresh" = quietly,
  ): Map<Item, Promise<Outcome[]>> =>
    new Map(
      [...new Set(wanted)].map((item) => {
        if (!isRepository(repository))
          return [item, Promise.reject(Error("Invalid repository"))];
        const key = keyOf(repository, item);
        if (late !== "fresh") return [item, known(key, late)];
        known.forget(key);
        return [item, known(key)];
      }),
    );
  return Object.assign(readOutcomes, {
    openLists,
    outdate: (repository: string) =>
      known.outdate((key) => key.startsWith(repository.toLowerCase() + " ")),
  });
}
