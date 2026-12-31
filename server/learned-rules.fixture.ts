// A project whose first rule from the reviews is merged, and the work that came since.
import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type Part } from "../shared/schema/parts.ts";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { type LessonRule } from "../shared/schema/lessons.ts";
import { type ShownRule } from "../shared/schema/learned-rules.ts";
import { idOf, look, rule, start, type Rule } from "./lessons.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { type PullStart } from "./sources/roles.ts";
import { openProjects } from "./storage/projects.ts";
import { openResults } from "./storage/results.ts";
import { automatic } from "./workflows.fixture.ts";

export const place = {
  file: "src/dates.test.ts",
  text: "each date has a zone",
};

const files = {
  [place.file]: 'test("Each date has a zone", () => check("dates"));\n',
  "AGENTS.md": "# App\n\n- Never log the name of a person.\n",
};

type Work = {
  // How many of them have a comment, the first ones.
  seen?: number;
  // Who reviewed them. Nobody without a use.
  use?: ProfileId | null;
  part?: Part;
  end?: "finished" | "failed";
  // Whether Ducky knows all that its reviewer wrote.
  known?: boolean;
  // Where the work began, and when.
  from?: string;
  startedAt?: string;
};

export async function rulesWorld(t: TestContext) {
  const l = await start(t, 0, automatic);
  const { w } = l;
  const starts = new Map<number, PullStart>();
  // The reviewer of each pull request.
  const launches = new Map<number, string>();
  const now = () => new Date().toISOString();
  let next = 7;
  w.services.readStarts = async (_, numbers) => {
    if (w.state.githubDown) throw Error("private");
    return numbers.flatMap((n) => starts.get(n) ?? []);
  };

  // Changes the default branch, and gives its commit. Null deletes a file.
  function change(all: Record<string, string | null> = {}) {
    for (const [file, text] of Object.entries(all)) {
      const path = join(w.github, file);
      mkdirSync(dirname(path), { recursive: true });
      if (text === null) rmSync(path);
      else writeFileSync(path, text);
    }
    memory.add(w.github);
    const id = memory.commit(w.github, "Change");
    memory.fetch(w.root);
    return id;
  }
  const g = {
    ...{ ...l, change, launches, starts },
    // The commit of the default branch now.
    main: () => memory.id(w.github, "main"),
    // This many pull requests that were reviewed and merged, for their numbers.
    work(count: number, more: Work = {}) {
      const { end = "finished", from = g.main(), known = true, part } = more;
      const { seen = 0, use = "reviewer" } = more;
      const projects = openProjects(w.dbPath);
      const results = openResults(w.dbPath);
      const numbers = Array.from({ length: count }, (_, i) => {
        w.pass(1);
        const startedAt = more.startedAt ?? now();
        const requestId = crypto.randomUUID();
        l.merge(1);
        const { mergedAt, number } = l.pulls.at(-1)!;
        starts.set(number, { number, mergedAt, start: from, startedAt });
        if (i >= seen) l.threads.set(number, []);
        if (!use) return number;
        launches.set(number, requestId);
        projects.reserve(
          {
            ...{ requestId, projectId: w.project.id, profile: use },
            ...{ orchestrator: "paseo", provider: "codex", instructions: "" },
            ...{ prNumber: number, marked: true, ended: true },
            ...{ status: "started", createdAt: now() },
          },
          requestId,
        );
        results.saveEnd(requestId, now(), end);
        if (known) results.settle(requestId);
        results.savePull(
          `https://github.com/example/app/pull/${number}`,
          { state: "merged", mergedAt, stamp: "" },
          i < seen
            ? [
                {
                  ...{ id: String(idOf(number)), at: now(), part },
                  ...{ launch: requestId, fate: "fixed" },
                },
              ]
            : [],
        );
        return number;
      });
      projects.close();
      results.close();
      return numbers;
    },
    // An agent writes the accepted rules, and its pull request is open.
    async opens() {
      const request = await l.apply();
      const { status, body } = await w.post("launch", request);
      assert.equal(status, 200, JSON.stringify(body));
      w.write(request);
      const number = next++;
      w.state.pullState = "OPEN";
      w.openPull(request, {
        ...{ number, url: `https://github.com/example/app/pull/${number}` },
      });
      await look(w);
      return number;
    },
    // Then it is merged.
    merges(all?: Record<string, string | null>) {
      const number = w.state.pull!.number;
      const commit = change(all);
      starts.set(number, { number, mergedAt: now(), commit });
      w.state.pullState = "MERGED";
      w.pass(1);
      return commit;
    },
    // What the owner answers to each rule, then the merge of the accepted ones.
    async accepts(all?: Record<string, string | null>) {
      const { rules } = (await l.last())!;
      for (const i of rules.keys()) await l.decide(i, "accepted");
      await g.opens();
      return g.merges(all);
    },
    async rules(): Promise<ShownRule[]> {
      const path = "lessons/rules?project=" + w.project.id;
      const { body, status } = await w.get(path);
      assert.equal(status, 200, JSON.stringify(body));
      return body;
    },
    // What an agent that learns reads now.
    async reads() {
      const { body, status } = await l.ask();
      assert.equal(status, 200, JSON.stringify(body));
      return body;
    },
    // An agent that learns has this answer. It goes on working.
    async sends(rules: Rule[], followed: object[] = [], more: object = {}) {
      assert.equal((await l.learn()).status, 200);
      return l.ask({ rules, followed, ...more });
    },
    ends: () => w.end(w.agent(l.learners().at(-1)!.requestId)),
  };
  change(files);
  return g;
}

export type RulesWorld = Awaited<ReturnType<typeof rulesWorld>>;

// What the agent says about a rule that is still there.
export const still = (id: string, pulls: number[] = [], more: object = {}) => ({
  ...{ rule: id, place, comments: pulls.map(idOf), ...more },
});

// A rule that came from 3 of 10 pull requests, and that is merged.
export async function withRule(
  t: TestContext,
  more: Rule = {},
  before: Work = {},
) {
  const g = await rulesWorld(t);
  const old = g.main();
  const early = g.work(10, { seen: 3, ...before });
  const { rules } = await g.taught([rule(early.slice(0, 3), more)]);
  const commit = await g.accepts();
  return { g, id: rules[0].id, early, old, commit };
}

// The same, and it came back in 3 of 10 since.
export async function withReturns(t: TestContext, more: Rule = {}) {
  const r = await withRule(t, more);
  const late = r.g.work(10, { seen: 3 });
  return { ...r, late, back: late.slice(0, 3) };
}

export const addedIn = (rules: LessonRule[]) =>
  rules.flatMap((r) => (r.type === "add" ? [r] : []));
