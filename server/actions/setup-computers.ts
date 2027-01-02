// The other computers of the owner: what Ducky uses there, and the ones that are paired.
import { z } from "zod";
import { firstTool } from "../../services/index.ts";
import { changeLine } from "../../shared/allowed.ts";
import { text } from "../../shared/schema/basics.ts";
import {
  computerAllows,
  computerCheck,
  computerName,
  computerRequest,
  isPaired,
  noSsh,
  onlyThere,
  sshName,
  toolsOn,
  usedTools,
  wayName,
  withTool,
  type SavedComputer,
  type UsedTools,
} from "../../shared/schema/computers.ts";
import {
  orchestratorId,
  orchestratorNames,
  provider,
  toolAnswer,
} from "../../shared/schema/tools.ts";
import { defineShared, type Action } from "../confirmations.ts";
import { type Context } from "../context.ts";
import { lookAgain, lookAt, lookFor, seenOf } from "../setup/again.ts";
import { none } from "../setup/setting.ts";
import { named } from "./common.ts";
import { madeDraft, wrong } from "./doing.ts";

const path = "/api/computers";

const ofDucky = { command: "computer", place: "ducky" } as const;

const savedIn = ({ services }: Context) => services.computers?.saved() ?? [];

const find = (ducky: Context, wanted: string) =>
  named(savedIn(ducky), wanted, "computer");

const pairingsIn = ({ services }: Context) =>
  services.relay?.look().pairings ?? [];

// What the owner chose about one. Its ID is not there, because the route makes it.
const choicesOf = (computer?: Omit<SavedComputer, "id">) =>
  computer && {
    ...{ name: computer.name, on: computer.on, ssh: computer.ssh },
    ...{ pairing: computer.pairing, ...usedTools(computer) },
  };

const requestOf = ({
  id,
  name,
  on,
  pairing,
  ssh,
  ...tools
}: SavedComputer) => ({
  ...{ id, name, on, ...usedTools(tools) },
  // One that joined can have no SSH name.
  ...(ssh !== noSsh && { ssh }),
  ...(pairing && { pairing }),
});

const toolNames = (computer: UsedTools) =>
  toolsOn(computer).map((t) => orchestratorNames[t]);

// For a tool with a pairing, `<tool>:Studio` names the one in its app on this computer, and
// `<tool>:none` removes it.
async function toolsFrom(ducky: Context, words: string[], now: UsedTools) {
  let tools: UsedTools = {};
  const used = new Map(Object.entries(usedTools(now)));
  for (const word of words) {
    const [id, ...rest] = word.split(":");
    const { data: tool } = orchestratorId.safeParse(id.toLowerCase());
    if (!tool)
      throw wrong(
        `There is no agent tool ${id}. Give ${orchestratorId.options.join(", ")}.`,
      );
    const way = rest.join(":");
    if (!isPaired(tool)) {
      if (way) throw wrong(`${orchestratorNames[tool]} has no pairing.`);
      tools = withTool(tools, tool, true);
      continue;
    }
    if (!way) {
      tools = withTool(tools, tool, used.get(tool) ?? onlyThere);
      continue;
    }
    if (way.toLowerCase() === none) {
      tools = withTool(tools, tool, onlyThere);
      continue;
    }
    const found = await ducky.services.checks?.pairings();
    const { id: pairing } = named(
      ...([found?.pairings ?? [], way, "pairing"] as const),
    );
    tools = withTool(tools, tool, pairing);
  }
  return tools;
}

const look = lookAgain(z.object({ id: text }), (ducky, { id }) =>
  choicesOf(savedIn(ducky).find((c) => c.id === id)),
);

// One computer with another choice.
function changed(
  ducky: Context,
  { id }: SavedComputer,
  change: (now: SavedComputer) => SavedComputer,
  made: { title: string; lines?: string[]; warnings?: string[]; done: string },
) {
  // Last, so that it is what is there now.
  const now = savedIn(ducky).find((c) => c.id === id)!;
  const next = change(now);
  return madeDraft(path, {
    ...{ ...made, request: requestOf(next) },
    seen: seenOf({ id }, choicesOf(now), choicesOf(next)),
    target: "computer " + id,
  });
}

const which = z.strictObject({ computer: text });

const checkIt = (name: string) =>
  `ducky computer check ${JSON.stringify(name)} says what is missing there.`;

const add = defineShared({
  ...{ ...ofDucky, name: "computer-add", needsCode: true, path },
  about:
    "Adds a computer that joined, or one that --computer names as SSH does. A joined one is then on, and another one is off.",
  values: ["name", "tools..."],
  input: z.strictObject({
    name: computerName,
    tools: z.array(text).min(1, "Name at least one agent tool"),
    computer: text.optional(),
    // Of one that joined, when it gets another name.
    pairing: text.optional(),
  }),
  async draft(ducky, _, { computer, name, pairing: wanted, tools: words }) {
    const tools = await toolsFrom(ducky, words, {});
    if (computer !== undefined && wanted !== undefined)
      throw wrong("Give --computer or a pairing, not both.");
    const taken = savedIn(ducky);
    if (taken.some((c) => c.name.toLowerCase() === name.toLowerCase()))
      throw wrong("Another computer already has this name.");
    const joined = pairingsIn(ducky).filter(
      ({ id, kind }) => kind === "run" && !taken.some((c) => c.pairing === id),
    );
    if (computer !== undefined && !sshName.safeParse(computer).success)
      throw wrong(
        "Give the SSH name of this computer without spaces, as after ssh in a terminal.",
      );
    if (computer === undefined && !joined.length)
      throw wrong(
        "No computer joined. Run ducky pair run here, then ducky join with the link there. Or give its SSH name with --computer.",
      );
    const pairing =
      computer === undefined
        ? named(joined, wanted ?? name, "computer that joined").id
        : undefined;
    const next = {
      ...{ name, on: !!pairing, ...tools },
      ...(pairing ? { pairing } : { ssh: computer! }),
    };
    return madeDraft(path, {
      request: computerRequest.parse(next),
      title: `Adds ${name}.`,
      lines: [
        "Reached by: " + (pairing ? wayName({ pairing }) : `SSH, ${computer}`),
        "Agent tools: " + toolNames(tools).join(", "),
        pairing ? "It is then on." : "It stays off until you turn it on.",
      ],
      warnings: pairing ? [computerAllows(name)] : [],
      seen: seenOf(
        { name: name.toLowerCase() },
        undefined,
        choicesOf({ ssh: noSsh, ...next }),
      ),
      target: "new computer " + name.toLowerCase(),
      done: pairing
        ? `Added ${name}. ${checkIt(name)}`
        : `Added ${name}. To use it: ducky computer on ${JSON.stringify(name)}`,
    });
  },
  // The route makes its ID, so only its name is known before.
  happened: lookAgain(z.object({ name: text }), (ducky, { name }) =>
    choicesOf(savedIn(ducky).find((c) => c.name.toLowerCase() === name)),
  ),
});

const on = defineShared({
  ...{ ...ofDucky, name: "computer-on", needsCode: true, path },
  about: "Lets agents work on another computer.",
  values: ["computer"],
  input: which,
  async draft(ducky, _, { computer }) {
    const found = find(ducky, computer);
    const { name } = found;
    if (!toolsOn(found).length)
      throw wrong(
        `Choose its agent tools first, with ducky computer tools ${JSON.stringify(name)} <tools>.`,
      );
    return changed(ducky, found, (now) => ({ ...now, on: true }), {
      title: `Turns on ${name}.`,
      lines: ["Agent tools: " + toolNames(found).join(", ")],
      warnings: [computerAllows(name)],
      done: `${name} is on. ${checkIt(name)}`,
    });
  },
  happened: look,
});

const off = defineShared({
  ...{ ...ofDucky, name: "computer-off", needsCode: false, path },
  about: "Stops to use another computer. Its work waits until you turn it on.",
  values: ["computer"],
  input: which,
  async draft(ducky, _, { computer }) {
    const found = find(ducky, computer);
    return changed(ducky, found, (now) => ({ ...now, on: false }), {
      title: `Turns off ${found.name}.`,
      done: `${found.name} is off.`,
    });
  },
});

const rename = defineShared({
  ...{ ...ofDucky, name: "computer-rename", needsCode: false, path },
  about: "Gives another computer another name.",
  values: ["computer", "name"],
  input: which.extend({ name: computerName }),
  async draft(ducky, _, { computer, name }) {
    const found = find(ducky, computer);
    return changed(ducky, found, (now) => ({ ...now, name }), {
      title: `Renames ${found.name}.`,
      done: changeLine("Name", found.name, name),
    });
  },
});

const tools = defineShared({
  ...{ ...ofDucky, name: "computer-tools", needsCode: true, path },
  about:
    "Chooses the agent tools that Ducky uses on another computer." +
    orchestratorId.options
      .filter(isPaired)
      .map(
        (id) => ` ${id}:<name> opens its windows from here with this pairing.`,
      )
      .join(""),
  values: ["computer", "tools..."],
  input: which.extend({ tools: z.array(text).min(1) }),
  async draft(ducky, _, { computer, tools: words }) {
    const found = find(ducky, computer);
    const isNone = words.length === 1 && words[0].toLowerCase() === none;
    if (isNone && found.on)
      throw wrong(
        `Turn it off first, with ducky computer off ${JSON.stringify(found.name)}.`,
      );
    const next = isNone ? {} : await toolsFrom(ducky, words, found);
    const line = changeLine("Agent tools", toolNames(found), toolNames(next));
    // A tool that is not named any more goes.
    const withNext = ({ id, name, on, pairing, ssh }: SavedComputer) => ({
      ...{ id, name, on, pairing, ssh, ...next },
    });
    return changed(ducky, found, withNext, {
      title: `Changes the agent tools on ${found.name}.`,
      ...{ lines: [line], done: line },
    });
  },
  happened: look,
});

const check = defineShared({
  ...{ ...ofDucky, name: "computer-check", needsCode: false },
  ...{ path: "/api/computers/check", values: ["computer"] },
  about: "Checks if another computer has what Ducky needs.",
  input: which,
  async draft(ducky, _, { computer }) {
    const { id, name } = find(ducky, computer);
    return madeDraft("/api/computers/check", {
      ...{ request: { id }, title: `Checks ${name}.` },
      ...{ target: "check " + id, done: `Checked ${name}.` },
    });
  },
  once({ body }) {
    const { data } = computerCheck.safeParse(body);
    return (
      data && {
        text: data.items
          .map(
            ({ help, ok, what }) =>
              `${what}: ${ok ? "ready" : (help ?? "missing")}`,
          )
          .join("\n"),
      }
    );
  },
});

const tryTool = defineShared({
  ...{ ...ofDucky, name: "computer-try", needsCode: false },
  ...{ path: "/api/tools", values: ["tool", "provider"] },
  about: `Looks again if an agent tool can start, such as ${firstTool()} codex. --computer looks on another computer.`,
  input: z.strictObject({
    ...{ tool: orchestratorId, provider, computer: text.optional() },
  }),
  async draft(ducky, _, { computer, provider, tool }) {
    const found = computer === undefined ? undefined : find(ducky, computer);
    const name = orchestratorNames[tool];
    const where = found ? " on " + found.name : "";
    return madeDraft("/api/tools", {
      request: { orchestrator: tool, provider, computer: found?.id },
      title: `Looks again at ${provider} in ${name}${where}.`,
      target: `tool ${tool} ${provider} ${found?.id ?? ""}`,
      done: `Looked again at ${provider} in ${name}${where}.`,
    });
  },
  once({ body }) {
    const { data } = toolAnswer.safeParse(body);
    return (
      data && {
        text: data.tools
          .map(
            ({ name, problem, unread }) =>
              `${name}: ${problem ?? (unread ? "Ducky could not read it now" : "can start")}`,
          )
          .join("\n"),
      }
    );
  },
});

const unpair = defineShared({
  ...{ ...ofDucky, name: "computer-unpair", needsCode: true },
  ...{ path: "/api/relay/remove", values: ["computer"] },
  about:
    "Removes the pairing of a computer with the relay. ducky computer lists them.",
  input: which,
  async draft(ducky, _, { computer }) {
    const { id, kind, name } = named(
      pairingsIn(ducky),
      ...([computer, "paired computer"] as const),
    );
    const used = savedIn(ducky).find((c) => c.pairing === id);
    return madeDraft("/api/relay/remove", {
      request: { id },
      title: `Removes the pairing of ${name}.`,
      lines: [
        kind === "use"
          ? "It can not use Ducky any more."
          : "It can not run agents of Ducky any more.",
      ],
      warnings: used
        ? [`Ducky cannot reach ${used.name} then. Join it again to use it.`]
        : [],
      seen: lookFor({ id }),
      ...{ target: "pairing " + id, done: `${name} is not paired any more.` },
    });
  },
  happened: lookAt(z.object({ id: text }), (ducky, { id }) =>
    pairingsIn(ducky).some((p) => p.id === id) ? "nothing" : "done",
  ),
});

export const computerActions: Action[] = [
  ...[add, on, off, rename, tools, check, tryTool, unpair],
];
