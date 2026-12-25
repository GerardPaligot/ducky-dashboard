import { z } from "zod";
import { byKey, quietly, type Late } from "./cache.ts";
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

// One that is open, or will be, changes sooner than one that ended. Only a merge is
// final, so a closed one is read again too.
const openSeconds = 60;
const endedSeconds = 300;

type Item = string | number;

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
// merged or closed. The ones that are wanted together share a call.
export function createOutcomes(read: Read) {
  async function ask(repository: string, wanted: Item[]) {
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
  type Wanted = {
    item: Item;
    resolve(found: Outcome[] | Promise<Outcome[]>): void;
  };
  const queues = new Map<string, Wanted[]>();
  function flush(repository: string) {
    const queue = queues.get(repository)!;
    queues.delete(repository);
    for (let i = 0; i < queue.length; i += size) {
      const batch = queue.slice(i, i + size);
      const answer = ask(
        repository,
        batch.map(({ item }) => item),
      );
      batch.forEach(({ item, resolve }, n) =>
        resolve(
          answer.then((rows) => {
            const found = rows["p" + n];
            // GitHub answers with the new name of a repository that was renamed.
            if (!found?.every((p) => matchesRepo(p, repository)))
              throw Error("Incomplete answer");
            // Branch names repeat in forks.
            return found.filter(
              (p) => typeof item === "number" || !p.isCrossRepository,
            );
          }),
        ),
      );
    }
  }
  const keyOf = (repository: string, item: Item) =>
    repository.toLowerCase() + " " + JSON.stringify(item);
  const known = byKey(
    (key) => {
      const [repository] = key.split(" ", 1);
      const item: Item = JSON.parse(key.slice(repository.length + 1));
      return new Promise<Outcome[]>((resolve) => {
        const queue = queues.get(repository);
        if (queue) queue.push({ item, resolve });
        else {
          queues.set(repository, [{ item, resolve }]);
          queueMicrotask(() => flush(repository));
        }
      });
    },
    (found) =>
      found.length && found.every((p) => p.state !== "OPEN")
        ? endedSeconds
        : openSeconds,
    undefined,
    4096,
  );
  // Shows an older answer while a new one is read, and tells `late` when it cannot
  // be read.
  const readOutcomes = (
    repository: string,
    wanted: Item[],
    late: Late = quietly,
  ): Map<Item, Promise<Outcome[]>> =>
    new Map(
      [...new Set(wanted)].map((item) => [
        item,
        validRepository(repository)
          ? known(keyOf(repository, item), late)
          : Promise.reject(Error("Invalid repository")),
      ]),
    );
  return Object.assign(readOutcomes, {
    forget: (repository: string) =>
      known.forgetAll((key) => key.startsWith(repository.toLowerCase() + " ")),
  });
}
