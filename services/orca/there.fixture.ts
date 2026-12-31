import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { failure } from "../../server/computers/disk.ts";
import { type Pretend } from "../../server/computers/pretend.fixture.ts";

// A program on the disk of a pretend computer.
export function install(there: Pretend, path: string, leadsTo?: string) {
  mkdirSync(dirname(there.path(path)), { recursive: true });
  if (leadsTo) symlinkSync(there.path(leadsTo), there.path(path));
  else writeFileSync(there.path(path), "");
  return path;
}

export const command = "/account/.local/bin/orca-ide";
export const folderOfOrca = "/account/.config/orca";

type Answer = (args: string[]) => unknown;

// The command of Orca there, with its accounts. `answer` says the rest.
export function orcaThere(
  there: Pretend,
  path = command,
  answer: Answer = () => ({}),
  folder = folderOfOrca,
) {
  install(there, path);
  const state = {
    answer,
    // Whether its app runs.
    reachable: true,
    accounts: [] as Record<string, unknown>[],
    active: null as string | null,
    own: {} as Record<string, unknown>,
    selects: true,
    // The tools whose accounts Orca does not list.
    unlisted: ["sample"],
    asked: [] as string[][],
  };
  there.programs[path] = async ({ argv, set }) => {
    if (set?.ORCA_USER_DATA_PATH !== folder) throw failure("EPERM");
    // Each command is for the Orca there, except those that Orca always asks there.
    const isOwn = ["account", "environment"].includes(argv[1]);
    const tail = [...(isOwn ? [] : ["--environment", "local"]), "--json"];
    assert.deepEqual(argv.slice(-tail.length), tail);
    const args = argv.slice(1, -tail.length);
    state.asked.push(args);
    const answer = (result: unknown) => ({ ok: true, result });
    if (args[0] === "status")
      return answer({ runtime: { reachable: state.reachable } });
    if (args[0] !== "account") return answer(await state.answer(args));
    const after = (name: string) => args[args.indexOf(name) + 1];
    if (state.unlisted.includes(after("--agent")))
      throw Object.assign(Error("refused"), {
        stdout: JSON.stringify({
          ok: false,
          error: { code: "invalid_argument" },
        }),
      });
    if (args[1] === "select" && state.selects)
      state.active =
        after("--account") === "system" ? null : after("--account");
    return answer({
      ...{ accounts: state.accounts, activeAccountId: state.active },
      ...state.own,
    });
  };
  return state;
}
