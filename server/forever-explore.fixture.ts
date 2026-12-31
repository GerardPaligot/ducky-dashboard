// Tries the stories of a small world, each with only a few things that go wrong, and checks
// that two situations with the same key go on in the same way. The workflows, the plans and
// the designs each have a world of their own.

// Something does not answer. It begins, Ducky checks twice, and it ends.
export const shortOutages = {
  code: "the code service does not answer for some minutes",
  tool: "the agent tool does not answer for some minutes",
  places: "there is no free place for some minutes",
  switch: "Start planned agents is off for some minutes",
  plugin: "the plugin of the harness is missing for some minutes",
};

// The same for the work on another computer only.
export const shortAway = {
  computer: "the computer of the work does not answer for some minutes",
};

export const outagesFor = ({ elsewhere }: { elsewhere?: true }) =>
  Object.entries(elsewhere ? { ...shortOutages, ...shortAway } : shortOutages);

// What can be wrong all the time while nobody does anything.
export const outages = {
  "with everything answering": undefined,
  "with the code service down": "code",
  "with the agent tool down": "tool",
  "with no free place": "places",
} as const;

export type Event = {
  name: string;
  // Who does it. Nobody asked for a surprise.
  by: "agent" | "service" | "owner" | "surprise";
  // An agent does not give what it was asked for.
  trouble?: true;
  run: () => Promise<void> | void;
};

// What the search needs to know of a world, which is one object that never changes in place.
export type Rules<W> = {
  now: () => W;
  load: (world: W) => void;
  pass: (minutes: number) => void;
  check: () => Promise<unknown>;
  // Ducky starts again, and then checks with this. So nothing can count on its memory.
  restart: () => () => Promise<unknown>;
  keyOf: () => string;
  eventsOf: () => Event[];
  // How much Ducky started, asked or merged.
  startsOf: (world: W) => number;
  // How a story ended. Those with one key can end in several ways, and the tables see each.
  endOf?: (world: W) => string | undefined;
};

// What a story has at most. To try every story takes minutes, and CI has a few seconds. What
// an agent does well has no limit, so a loop of such steps is found.
export type Limits = {
  // How many surprises come, and how often an agent does not give what it was asked for.
  wrong: number;
  // How often the owner does something.
  acts: number;
};

// For a kind of workflow, plan, design or result that says nothing else.
export const usual: Limits = { wrong: 1, acts: 1 };

export type Node<W> = {
  key: string;
  world: W;
  // Where it came from first, so that a failure can tell the story.
  from?: Node<W>;
  by?: string;
  // What went wrong until here, and what the owner did, at least.
  wrong: number;
  acts: number;
  // The search did not try everything here, because of its limits.
  cut?: true;
  // `starts` when Ducky started, asked or merged something.
  next: { event: Event; to: Node<W>; starts: boolean }[];
};

export const storyOf = <W>(node: Node<W>): string =>
  node.from ? `${storyOf(node.from)} → ${node.by}` : "the task starts";

// Ducky checks until nothing changes any more. `key` is what it was before the event, so an
// event that changed nothing needs one check.
export async function settle<W>(
  { keyOf, pass, restart }: Pick<Rules<W>, "keyOf" | "pass" | "restart">,
  story: () => string,
  key = "",
) {
  const check = restart();
  for (let i = 0; i < 9; i++) {
    await check();
    const next = keyOf();
    if (next === key) return key;
    key = next;
    pass(3);
  }
  throw Error(`It never settles: ${story()}`);
}

async function follow<W>(
  rules: Rules<W>,
  { key, world }: { key: string; world: W },
  event: Event,
  story: () => string,
) {
  rules.load(world);
  await event.run();
  return settle(rules, () => `${story()} → ${event.name}`, key);
}

export async function explore<W>(rules: Rules<W>, most: Limits = usual) {
  const { eventsOf, load, now, startsOf } = rules;
  const nodes = new Map<string, Node<W>>();
  const add = (key: string, more: Omit<Node<W>, "key" | "world" | "next">) => {
    const node: Node<W> = { key, world: now(), next: [], ...more };
    nodes.set(key, node);
    return node;
  };
  const first = add(await settle(rules, () => "the task starts"), {
    wrong: 0,
    acts: 0,
  });
  // Known keys that another story reached too, to prove that they are one.
  const again = new Map<string, { world: W; from: Node<W>; by: string }>();
  const queue = [first];
  let events = 0;
  const overs = new Map<string, W>();
  for (const node of queue) {
    load(node.world);
    node.next = [];
    node.cut = undefined;
    for (const event of eventsOf()) {
      const isWrong = event.by === "surprise" || event.trouble;
      const wrong = node.wrong + (isWrong ? 1 : 0);
      const acts = node.acts + (event.by === "owner" ? 1 : 0);
      if (wrong > most.wrong || acts > most.acts) {
        node.cut = true;
        continue;
      }
      events++;
      const key = await follow(rules, node, event, () => storyOf(node));
      const known = nodes.get(key);
      const end = rules.endOf?.(now());
      if (end) overs.set(end, now());
      const starts = startsOf(now()) > startsOf(node.world);
      const to =
        known ??
        add(key, {
          ...{ from: node, by: event.name },
          ...{ wrong, acts },
        });
      if (!known) queue.push(to);
      else {
        if (!again.has(key) && known.world !== now())
          again.set(key, { world: now(), from: node, by: event.name });
        if (wrong < known.wrong || acts < known.acts) {
          known.wrong = Math.min(wrong, known.wrong);
          known.acts = Math.min(acts, known.acts);
          queue.push(known);
        }
      }
      node.next.push({ event, to, starts });
    }
    if (nodes.size > 50_000) throw Error("More than 50,000 situations.");
  }
  const differences: string[] = [];
  let turn = 0;
  for (const [key, second] of again) {
    const node = nodes.get(key)!;
    const known = new Map(node.next.map((n) => [n.event.name, n.to.key]));
    load(node.world);
    const own = eventsOf().map((e) => e.name);
    load(second.world);
    const others = eventsOf();
    const story = () => `${storyOf(second.from)} → ${second.by}`;
    const differ = (what: string) =>
      differences.push(`${storyOf(node)}\n  and ${story()}\n  ${what}`);
    if (own.join() !== others.map((e) => e.name).join()) {
      differ(`have other events:\n  ${own}\n  ${others.map((e) => e.name)}`);
      continue;
    }
    // One event for each, and another one each time, because all of them take too long.
    const tried = others.filter((e) => known.has(e.name));
    const event = tried[turn++ % tried.length];
    if (!event) continue;
    const a = known.get(event.name);
    const b = await follow(rules, { key, world: second.world }, event, story);
    if (a !== b) differ(`differ after "${event.name}":\n  ${a}\n  ${b}`);
  }
  return {
    ...{ nodes: [...nodes.values()], events, differences },
    ...{ overs: [...overs.values()], proved: again.size },
  };
}

export type Failure<W> = { story: string; what: string; node: Node<W> };

export const failure = <W>(node: Node<W>, what: string): Failure<W> => ({
  ...{ node, what },
  story: `${storyOf(node)} → ${what}`,
});

// The shortest story of each problem says enough. `placeOf` tells two problems with the same
// words apart.
export function storiesOf<W>(
  failures: Failure<W>[],
  placeOf: (world: W) => string | undefined = () => undefined,
) {
  const found = new Map<string, Failure<W> & { count: number }>();
  for (const one of failures) {
    const what = `${placeOf(one.node.world)}: ${one.what.replace(/[0-9a-f]{8,}|\d+/g, "#")}`;
    const known = found.get(what);
    if (known) known.count++;
    else found.set(what, { ...one, count: 1 });
  }
  return [...found.values()].map((f) => `${f.story} (${f.count} times)`);
}

// From everywhere, something leads to the end, or to the owner.
export function ends<W>(nodes: Node<W>[], isEnd: (world: W) => boolean) {
  const before = new Map<Node<W>, Node<W>[]>();
  for (const node of nodes)
    for (const { to } of node.next)
      before.set(to, [...(before.get(to) ?? []), node]);
  const reach = nodes.filter((n) => n.cut || isEnd(n.world));
  const known = new Set(reach);
  for (const node of reach)
    for (const one of before.get(node) ?? [])
      if (!known.has(one)) {
        known.add(one);
        reach.push(one);
      }
  return nodes
    .filter((n) => !known.has(n))
    .map((n) => failure(n, "nothing leads to an end or to you"));
}

// Without the owner and without a surprise, nothing starts again and again.
export function limits<W>(nodes: Node<W>[]) {
  const own = (n: Node<W>) =>
    n.next.filter(
      ({ event }) => event.by === "agent" || event.by === "service",
    );
  // The groups of situations that lead to each other.
  const index = new Map<Node<W>, number>();
  const low = new Map<Node<W>, number>();
  const group = new Map<Node<W>, number>();
  const open: Node<W>[] = [];
  let groups = 0;
  for (const root of nodes) {
    if (index.has(root)) continue;
    const work = [{ node: root, i: 0 }];
    while (work.length) {
      const step = work.at(-1)!;
      const { node } = step;
      if (!step.i) {
        index.set(node, index.size);
        low.set(node, index.get(node)!);
        open.push(node);
      }
      const next = own(node)[step.i++];
      if (next) {
        if (!index.has(next.to)) work.push({ node: next.to, i: 0 });
        else if (!group.has(next.to))
          low.set(node, Math.min(low.get(node)!, index.get(next.to)!));
        continue;
      }
      work.pop();
      const parent = work.at(-1)?.node;
      if (parent) low.set(parent, Math.min(low.get(parent)!, low.get(node)!));
      if (low.get(node) !== index.get(node)) continue;
      groups++;
      let one;
      do group.set((one = open.pop()!), groups);
      while (one !== node);
    }
  }
  return nodes.flatMap((n) =>
    own(n)
      .filter(({ starts, to }) => starts && group.get(to) === group.get(n))
      .map(({ event }) =>
        failure(n, `${event.name}, and this can repeat forever`),
      ),
  );
}

// Does the events with these words in their names, one after the other.
export async function play<W>(rules: Rules<W>, ...words: string[]) {
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      await rules.check();
      rules.pass(3);
    }
  };
  await settle();
  for (const word of words) {
    const event: Event | undefined = rules
      .eventsOf()
      .find((e) => e.name.includes(word));
    if (!event) throw Error(`Nothing here is "${word}".`);
    await event.run();
    await settle();
  }
}
