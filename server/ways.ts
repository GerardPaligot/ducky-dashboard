import { existsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { services } from "../services/index.ts";
import { setWays, type Way } from "../services/ways.ts";
import { expandHome } from "./config.ts";
import { type Variables } from "./sources/variables.ts";
import { type OpenSettings, type Settings } from "./storage/settings.ts";

type Launchers = NonNullable<Settings["services"]>;

const chosen = services.flatMap(({ folder, launcher }) =>
  launcher ? [{ folder, ...launcher }] : [],
);

// Whether an older version made this database. When this version makes one, it leaves an empty
// file beside it that says so, because the owner can remove the settings with their choice.
// Call it before anything opens the database.
export function isFromBefore(dbPath: string) {
  const mark = dbPath + ".new-ways";
  if (existsSync(dbPath)) return !existsSync(mark);
  writeFileSync(mark, "", { mode: 0o600 });
  return false;
}

// How Ducky runs the command of each service that can have a launcher. The first start of this
// version decides once: an installation of before keeps the launcher that it used, and a new
// one uses the public command.
export function openWays(
  settings: OpenSettings,
  fromBefore: boolean,
  // Only for the public command. It empties the variables of this process.
  open: (names: { prefix: string; token: string }) => Variables,
  home = homedir(),
) {
  const variables = new Map<string, Variables>();
  let ways: Record<string, Way> = {};
  function read(): Record<string, Way> {
    let { services: known = {} } = settings.read();
    // Whether the file of the launcher is there does not count: a problem of today must not
    // turn into a choice.
    const first = chosen.flatMap(
      ({ folder, usual }): [string, Launchers[0]][] =>
        known[folder]?.launcher === undefined
          ? [
              [
                folder,
                {
                  ...known[folder],
                  launcher: fromBefore
                    ? { ...usual, command: expandHome(usual.command, home) }
                    : null,
                },
              ],
            ]
          : [],
    );
    if (first.length) {
      known = { ...known, ...Object.fromEntries(first) };
      settings.change((now) => ({ ...now, services: known }));
    }
    return Object.fromEntries(
      chosen.map(({ folder }): [string, Way] => {
        const launcher = known[folder]?.launcher;
        return [
          folder,
          launcher
            ? {
                kind: "launcher",
                skill: launcher.skill,
                command: launcher.command,
              }
            : { kind: "public" },
        ];
      }),
    );
  }
  function refresh() {
    try {
      ways = read();
    } catch {
      // Neither way is safe to guess. The next question tries again.
      ways = Object.fromEntries(
        chosen.map(({ folder }) => [folder, { kind: "unknown" }]),
      );
    }
    for (const { folder, variables: names } of chosen)
      if (ways[folder].kind === "public" && !variables.has(folder))
        variables.set(folder, open(names));
    setWays(ways);
  }
  const all = () => {
    if (Object.values(ways).some(({ kind }) => kind === "unknown")) refresh();
    return ways;
  };
  refresh();
  return {
    way: (folder: string) => all()[folder],
    variables: (folder: string) => variables.get(folder)!,
    // For the page. A path has the name of the home folder, so it stays here.
    shown: (): Record<string, Way> =>
      Object.fromEntries(
        Object.entries(all()).map(([folder, way]) => [
          folder,
          way.kind === "launcher" ? { kind: way.kind, skill: way.skill } : way,
        ]),
      ),
  };
}
