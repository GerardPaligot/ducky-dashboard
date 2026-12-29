import { reasonOf } from "../../server/sources/problems.ts";
import { type Adapter } from "../../server/sources/roles.ts";
import { UnreadableSettings } from "../../server/storage/settings.ts";
import { asana } from "./index.ts";

// Runs the launcher of the owner, or the public command. One never replaces the other: the
// owner chose the launcher for what it protects.
export const command: NonNullable<Adapter["command"]> =
  ({ start, variables, way }) =>
  async (name, args, heard) => {
    const now = way();
    if (now.kind === "launcher" && now.command)
      return start(name, args, heard, { file: now.command });
    if (now.kind !== "public") throw new UnreadableSettings();
    const { again, read } = variables();
    const ask = async () =>
      start(name, args, heard, {
        file: asana.command,
        // The config of the command can choose a table.
        env: { ...(await read()), ASANA_CLI_OUTPUT: "json" },
      });
    try {
      return await ask();
    } catch (error) {
      if (reasonOf(error, asana.name) !== "signedOut" || !(await again()))
        throw error;
      return ask();
    }
  };
