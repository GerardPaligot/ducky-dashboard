// The settings of the owner that are not in the project. The release script and the setup of
// the remote access read them without the server, so they are in a file and not in the database.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { repositoryName } from "../../shared/schema/updates.ts";
import { savedComputer } from "../../shared/schema/computers.ts";
import { Refusal } from "../refusal.ts";

// The program that Ducky runs for a service in place of its public command, with the skill that
// the agents then use, so that no prompt goes around it.
export const launcher = z.looseObject({
  command: z.string().startsWith("/"),
  skill: z.string().regex(/^[a-z0-9][a-z0-9:-]{0,63}$/),
});

// A key that this version does not know stays, because a newer one wrote it.
const settings = z.looseObject({
  // Where the versions of Ducky come from, when it is not the repository of package.json.
  updates: z.looseObject({ repository: repositoryName }).optional(),
  // By the folder of a service.
  services: z
    .record(
      z.string(),
      z.looseObject({
        workspace: z.string().optional(),
        // `null` is the public command. Absent when nobody decided yet.
        launcher: launcher.nullable().optional(),
      }),
    )
    .optional(),
  // The other computers that run agents.
  computers: z.array(savedComputer.loose()).optional(),
  remote: z
    .looseObject({
      origin: z.string(),
      server: z.string(),
      gateway: z
        .looseObject({
          folder: z.string(),
          listen: z.string(),
          allow: z.array(z.string()),
        })
        .optional(),
    })
    .optional(),
});

export type Settings = z.infer<typeof settings>;

// Beside the database, so a server with a scratch database has its own settings.
export const settingsFile = (dbPath: string) =>
  join(dirname(dbPath), "settings.json");

export class UnreadableSettings extends Refusal {
  constructor() {
    super(409, "Ducky cannot read settings.json. Correct it or remove it.");
  }
}

// Without a path, the settings are only in memory, for the tests.
export function openSettings(path?: string) {
  let kept: Settings = {};
  function read(): Settings {
    if (!path) return kept;
    if (!existsSync(path)) return {};
    try {
      return settings.parse(JSON.parse(readFileSync(path, "utf8")));
    } catch {
      throw new UnreadableSettings();
    }
  }
  return {
    read,
    change(edit: (now: Settings) => Settings) {
      const next = edit(read());
      if (!path) {
        kept = next;
        return;
      }
      const draft = path + ".new";
      writeFileSync(draft, JSON.stringify(next, null, 2) + "\n", {
        mode: 0o600,
      });
      renameSync(draft, path);
    },
  };
}

export type OpenSettings = ReturnType<typeof openSettings>;
