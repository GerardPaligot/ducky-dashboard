// One test for each kind of workflow: it tries every story, then each rule in every situation.
import assert from "node:assert/strict";
import { after, before, test, type TestContext } from "node:test";
import {
  closeWorld,
  openWorld,
  type Kind,
  type World,
} from "./forever.fixture.ts";
import { storiesOf } from "./forever-explore.fixture.ts";
import * as rules from "./forever-rules.fixture.ts";
import { search } from "./forever-search.fixture.ts";
import { mostOf, type KindName } from "./forever-tables.fixture.ts";

const stepOf = ({ run }: World) => (run.state as { step?: string }).step;
const shortest = (failures: rules.Failure[]) => storiesOf(failures, stepOf);

// One line for each kind, also when it is right. The time only says how much there is to try.
export function report(
  t: TestContext,
  name: string,
  { events, nodes }: { events: number; nodes: unknown[] },
  began: number,
  failures: Record<string, string[]>,
) {
  const seconds = ((performance.now() - began) / 1000).toFixed(1);
  t.diagnostic(
    `${name}: ${nodes.length} situations, ${events} events, ${seconds} s`,
  );
  const said = Object.entries(failures).flatMap(([rule, stories]) =>
    stories.slice(0, 5).map((story) => `${rule}: ${story}`),
  );
  assert.equal(said.length, 0, "\n" + said.join("\n\n"));
}

export function proveKinds(kinds: Record<string, Omit<Kind, "name">>) {
  before(openWorld);
  after(closeWorld);
  for (const [name, kind] of Object.entries(kinds))
    test(name, async (t) => {
      const began = performance.now();
      const found = await search({ name, ...kind }, mostOf[name as KindName]);
      const { ends, silence, asks, resume, acted } = rules;
      const failures: Record<string, string[]> = {
        "key: two situations with the same key differ": found.differences,
        ends: shortest(ends(found)),
        silence: shortest(await silence(found)),
        paused: shortest(await rules.paused(found)),
        acted: shortest(await acted(found)),
        asks: shortest(asks(found)),
        resume: shortest(await resume(found)),
        "resume after 14 days": shortest(await rules.resumeLate(found)),
        limits: shortest(rules.limits(found)),
        once: shortest(rules.once(found)),
        visited: rules.visited(found),
      };
      report(t, name, found, began, failures);
    });
}
