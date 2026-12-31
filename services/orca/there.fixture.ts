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
export const runtimeId = "the-paired-orca";

// The command of Orca there, with its accounts.
export function orcaThere(there: Pretend, path = command) {
  install(there, path);
  const state = {
    runtimeId,
    accounts: [] as Record<string, unknown>[],
    active: null as string | null,
    own: {} as Record<string, unknown>,
    selects: true,
    // The tools whose accounts Orca does not list.
    unlisted: ["sample"],
    asked: [] as string[][],
  };
  there.programs[path] = ({ argv, set }) => {
    if (set?.ORCA_USER_DATA_PATH !== folderOfOrca) throw failure("EPERM");
    const args = argv.slice(1, -1);
    state.asked.push(args);
    const answer = (result: unknown) => ({
      ...{ ok: true, result, _meta: { runtimeId: state.runtimeId } },
    });
    if (args[0] === "status")
      return answer({ runtime: { runtimeId: state.runtimeId } });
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
