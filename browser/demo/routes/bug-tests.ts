import {
  markedId,
  sameVersion,
  testUseOf,
  versionOf,
} from "../../../shared/bug-tests.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import {
  fewestBugs,
  type BugTestRequest,
  type KnownBug,
  type ShownBugTest,
  type ShownBugTests,
} from "../../../shared/schema/bug-tests.ts";
import { ago, pullUrl } from "../data/basics.ts";
import * as known from "../data/bug-tests.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { changed, read } from "../state.ts";

const gone = "This test is not there any more. Refresh the page.";

const refuse = (status: number, message: string): never => {
  throw new Refusal(status, message);
};

const testsOf = new Map([[known.reviewer.id, known.tests]]);
const takenOut = new Set<string>();

const botOf = (id: string | null) =>
  read().bots!.find((b) => b.id === id && !b.deleted && testUseOf(b)) ??
  refuse(404, "This bot has no test on known bugs.");

// Only one project of the demo has known bugs. A finding that the owner marked is one too.
function bugsOf(projectId: string | null): KnownBug[] {
  if (projectId !== known.projectId) return [];
  const marked = [...testsOf].flatMap(([botId, tests]) =>
    tests.flatMap(({ id, result }) =>
      result.others
        .filter((o) => o.marked)
        .map(({ label, pull }) => ({
          ...{ pull, url: pullUrl(pull), findings: [markedId(id, label)] },
          ...{ foundBy: [botId], takenOut: false, usable: true },
        })),
    ),
  );
  return [...known.bugs, ...marked].map((b) => ({
    ...b,
    takenOut: b.findings.some((f) => takenOut.has(f)),
  }));
}

const usable = (projectId: string) =>
  bugsOf(projectId).filter((b) => b.usable && !b.takenOut);

function show(projectId: string, bot: Bot): ShownBugTests {
  return {
    bugs: bugsOf(projectId),
    missing: Math.max(0, fewestBugs - usable(projectId).length),
    tests: (testsOf.get(bot.id) ?? []).map((test) => ({
      ...test,
      result: {
        ...test.result,
        old: !test.versions.some((v) => sameVersion(v, versionOf(bot))),
      },
    })),
    price: known.price,
  };
}

function update(id: string, next: (old: ShownBugTest) => ShownBugTest) {
  for (const [botId, tests] of testsOf)
    if (tests.some((t) => t.id === id)) {
      testsOf.set(
        botId,
        tests.map((t) => (t.id === id ? next(t) : t)),
      );
      return changed();
    }
  refuse(404, gone);
}

const isRunning = ({ state }: ShownBugTest) => state.kind === "running";

// The agents of the demo find every other bug, with each version.
function start({
  botId,
  change,
  projectId,
  pulls,
  requestId,
}: Extract<BugTestRequest, { type: "start" }>) {
  const bot = botOf(botId);
  const bugs = usable(projectId);
  if (bugs.length < fewestBugs)
    refuse(409, `A test needs ${fewestBugs} known bugs.`);
  if ([...testsOf.values()].flat().some(isRunning))
    refuse(
      409,
      "A test already runs in this project. Wait for its end, or stop it.",
    );
  const versions = [versionOf(bot), ...(change ? [change] : [])];
  const read = [...new Set(bugs.map((b) => b.pull))].slice(0, pulls);
  const count = bugs.filter((b) => read.includes(b.pull)).length;
  const none = { ...{ found: 0, others: 0, time: 0 }, only: [] };
  const test: ShownBugTest = {
    ...{ id: requestId, createdAt: ago(0), versions, pulls: read.length },
    ...{ state: { kind: "running" }, compared: 0, working: 1 },
    result: {
      ...{ bugs: 0, unread: 0, others: [], leftOut: [], old: false },
      versions: versions.map(() => none),
    },
  };
  testsOf.set(botId, [test, ...(testsOf.get(botId) ?? [])]);
  setTimeout(
    () =>
      update(requestId, (old) =>
        isRunning(old)
          ? {
              ...{ ...old, state: { kind: "done", at: ago(0) } },
              ...{ compared: read.length, working: 0 },
              result: {
                ...{ ...old.result, bugs: count },
                clear: change && false,
                versions: versions.map(() => ({
                  ...{ ...none, found: Math.ceil(count / 2) },
                  time: 8 * 60_000 * read.length,
                })),
              },
            }
          : old,
      ),
    4000,
  );
}

function handle(request: BugTestRequest) {
  switch (request.type) {
    case "start":
      return start(request);
    case "stop":
      return update(request.id, (old) =>
        isRunning(old)
          ? {
              ...{ ...old, working: 0 },
              state: { kind: "stopped", at: ago(0), reason: "You stopped it." },
            }
          : old,
      );
    case "drop":
      return update(request.id, (old) => ({ ...old, dropped: true }));
    case "mark":
      return update(request.id, (old) => ({
        ...old,
        result: {
          ...old.result,
          others: old.result.others.map((o) =>
            o.label === request.label ? { ...o, marked: request.real } : o,
          ),
        },
      }));
    case "bug":
      for (const id of request.findings)
        if (request.out) takenOut.add(id);
        else takenOut.delete(id);
  }
}

export const bugTests: Route[] = [
  {
    method: "GET",
    path: "/api/bug-tests",
    answer: ({ query }) =>
      show(query.get("project") ?? "", botOf(query.get("bot"))),
  },
  {
    method: "POST",
    path: "/api/bug-tests",
    answer({ value }: Call<BugTestRequest>) {
      handle(value);
    },
  },
];
