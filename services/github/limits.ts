import { z } from "zod";
import {
  LimitReached,
  isAnswer,
  reasonOf,
  said,
} from "../../server/sources/problems.ts";
import { type Limits } from "../../server/sources/roles.ts";
import { type Headers, type Read } from "../../server/sources/run.ts";
import { createPoints, type Limit, type Pool } from "./points.ts";

const poolOf = ([first, second]: string[]): Pool =>
  first === "api" && second !== "graphql" ? "core" : "graphql";

// Without an end, GitHub asks to wait a minute, then longer each time.
const shortestWait = 60_000;
const longestWait = 900_000;

// The end that GitHub gives is rounded to a second.
const margin = 1_000;

// Two callers that ask the same within this time share one answer.
const together = 1_000;

const isWrite = (args: string[]) =>
  args[1] === "merge" || args.includes("--method");

// What the hour of GitHub says that a command was for. Never of which repository.
const nameOf = (args: string[]) =>
  args
    .find((arg) => arg.startsWith("query="))
    ?.match(/^query=\s*query (\w+)/)?.[1] ?? args.slice(0, 2).join(" ");

const spent = z.object({
  data: z.object({ rateLimit: z.object({ cost: z.number() }) }),
});

// Holds the commands of gh while the limit of GitHub lasts, and shares their answers.
export function createGitHubLimits() {
  const points = createPoints();
  const { limits } = points;
  // The limit for the points holds everything.
  const heldFor = (args: string[]) =>
    points.held(poolOf(args)) ?? points.held("graphql");
  function check(args: string[]) {
    const held = heldFor(args);
    if (held) throw new LimitReached(held.until);
  }
  function through(run: Read): Read {
    const asking = new Map<Pool, Promise<Limit>>();
    const running = new Map<
      string,
      { since: number; value: Promise<unknown> }
    >();
    // This request does not count in the limit. It can describe another count than the one
    // that refused.
    const readEnd = async (pool: Pool) => {
      const answer = await run("gh", ["api", "rate_limit"]).catch(() => null);
      const { reset } =
        (
          answer as {
            resources?: Record<string, { reset?: number }>;
          } | null
        )?.resources?.[pool] ?? {};
      return reset && reset * 1000;
    };
    async function findEnd(
      pool: Pool,
      error: unknown,
      headers?: Headers,
    ): Promise<Limit> {
      const now = Date.now();
      const wait = Math.min(
        (limits.get(pool)?.wait ?? shortestWait / 2) * 2,
        longestWait,
      );
      const seconds = Number(headers?.get("retry-after"));
      const isEmpty = headers?.get("x-ratelimit-remaining") === "0";
      const given = seconds
        ? now + seconds * 1000
        : isEmpty && Number(headers.get("x-ratelimit-reset")) * 1000;
      // The hour says nothing about the limit for too many requests at once.
      const known = /secondary rate limit/i.test(said(error))
        ? undefined
        : pool === "graphql" && points.lowest()?.left === 0
          ? points.lowest()?.until
          : await readEnd(pool);
      const until = [given, known].find((end) => end && end > now) || undefined;
      return { until, wait, ends: until ? until + margin : now + wait };
    }
    async function reach(pool: Pool, error: unknown, headers?: Headers) {
      // Another command that ran at the same time has already asked.
      const reached = points.held(pool);
      if (reached) return new LimitReached(reached.until);
      const known = asking.get(pool) ?? findEnd(pool, error, headers);
      asking.set(pool, known);
      try {
        const limit = await known;
        limits.set(pool, limit);
        return new LimitReached(limit.until);
      } finally {
        asking.delete(pool);
      }
    }
    async function ask(command: string, args: string[]) {
      const pool = poolOf(args);
      const limit = limits.get(pool);
      let headers: Headers | undefined;
      const heard = (found: Headers) => {
        headers = found;
        points.hear(found);
      };
      const count = (answer?: unknown) => {
        if (pool !== "graphql") return;
        const cost = spent.safeParse(answer).data?.data.rateLimit.cost;
        points.spend(nameOf(args), cost ?? 1);
      };
      try {
        const answer = await run(command, args, heard);
        count(answer);
        // One that started before the limit says nothing about its end.
        if (limit && limits.get(pool) === limit) limits.delete(pool);
        return answer;
      } catch (error) {
        if (isAnswer("GitHub", error)) {
          count();
          throw error;
        }
        throw reasonOf(error, "GitHub") === "limit"
          ? await reach(pool, error, headers)
          : error;
      }
    }
    return (command, args) => {
      if (isWrite(args)) {
        // What was asked before it is wrong after it.
        running.clear();
        return ask(command, args).finally(() => running.clear());
      }
      const key = args.join("\0");
      const same = running.get(key);
      if (same && Date.now() - same.since < together) return same.value;
      const entry = { since: Date.now(), value: ask(command, args) };
      running.set(key, entry);
      const end = () => {
        if (running.get(key) === entry) running.delete(key);
      };
      entry.value.then(end, end);
      return entry.value;
    };
  }
  return { ...points, check, through } satisfies Limits;
}
