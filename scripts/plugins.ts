// Says if each account of Claude Code and Codex on this computer has the plugin that the bots
// of an earlier installation start with. It asks the local Paseo and Orca, and reads the files
// as Ducky does before a start. It opens no database of Ducky, starts no server and writes
// nothing. It never prints a name, an email or a path:
//
//   npm run plugins
import { homedir } from "node:os";
import { join } from "node:path";
import { type Orchestrator } from "../server/orchestrators/index.ts";
import { type FoundSkill } from "../server/orchestrators/tools.ts";
import { earlier } from "../server/storage/harnesses.ts";
import { createOrca, orca } from "../services/orca/server.ts";
import { createPaseo } from "../services/paseo/server.ts";

const longest = 60_000;
const names = { claude: "Claude Code", codex: "Codex" };

const orchestrators: [string, Orchestrator][] = [
  ["Paseo", createPaseo()],
  [
    "Orca",
    process.platform === "linux"
      ? createOrca(orca, join(homedir(), ".config/orca"))
      : createOrca(),
  ],
];

const late = new Promise<never>((_, reject) => {
  setTimeout(() => reject(Error("Too slow")), longest).unref();
});
late.catch(() => {});

// All the skills have to be there, because each one starts a use.
const wordFor = (found: FoundSkill[]) =>
  found.every((one) => one === "there")
    ? "found"
    : found.includes("unknown")
      ? "not checked"
      : "missing";

async function check(
  name: string,
  orchestrator: Orchestrator,
  provider: keyof typeof names,
) {
  const start = `${name} · ${names[provider]}`;
  if (earlier.kind !== "custom") return [];
  const plugin = earlier.plugins[provider];
  const skills = [
    ...new Set(Object.values(earlier.uses).map(({ skill }) => skill)),
  ].map((skill) => `${plugin}:${skill}`);
  try {
    const accounts = await Promise.race([
      orchestrator.accounts(provider),
      late,
    ]);
    if (!accounts.length) return [`${start}: no account`];
    return await Promise.all(
      accounts.map(async ({ id }, i) => {
        const word = await Promise.race([
          // No project, because one can turn a plugin on or off.
          orchestrator.skills!({
            ...{ provider, account: id, root: "/", names: skills },
          }),
          late,
        ]).then(wordFor, () => "not checked");
        return `${start} · account ${i + 1}: ${word}`;
      }),
    );
  } catch {
    return [`${start}: not checked`];
  }
}

const lines = await Promise.all(
  orchestrators.flatMap(([name, orchestrator]) =>
    (["claude", "codex"] as const).map((provider) =>
      check(name, orchestrator, provider),
    ),
  ),
);
for (const line of lines.flat()) console.log(line);
// A command that hangs does not keep this one.
process.exit(0);
