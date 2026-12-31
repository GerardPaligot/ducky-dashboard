import { isAbsolute, join } from "node:path";
import { z } from "zod";
import {
  codeOf,
  failure,
  isMissing,
  readText,
} from "../../server/computers/disk.ts";
import { type Link } from "../../server/computers/link.ts";
import { type Provider } from "../../shared/schema/tools.ts";

// The folder of the settings that the Orca of another computer gives a tool. An account that
// Orca manages has its own. Orca has no command that says it from here.

const index = z.object({ activeProfileId: z.string().regex(/^[\w-]+$/) });

const activeCodex = `
  SELECT json_extract(account.value, '$.managedHomePath') AS home
  FROM profile_state_documents AS document,
    json_each(document.payload, '$.codexManagedAccounts') AS account
  WHERE document.domain = 'settings' AND json_extract(account.value, '$.id') = coalesce(
    json_extract(document.payload, '$.activeCodexManagedAccountIdsByRuntime.host'),
    json_extract(document.payload, '$.activeCodexManagedAccountId'))`;

// Undefined for the usual one, which is also the one of an Orca without accounts.
async function managed(
  { disk, query }: Pick<Link, "disk" | "query">,
  data: string,
  provider: Provider,
) {
  if (provider === "claude")
    // Orca writes it before each start. It is empty for the own sign-in of Claude Code.
    return readText(disk, join(data, "claude-profiles/selected-host"));
  if (provider !== "codex") return;
  const { activeProfileId } = index.parse(
    JSON.parse(await readText(disk, join(data, "orca-profile-index.json"))),
  );
  const path = join(data, "profiles", activeProfileId, "profile-state.db");
  const [row] = await query(path, activeCodex).catch(async (error) => {
    // A database that is locked or closed fails here too, and says nothing about its format.
    if (codeOf(error) === "ESQLITE")
      await query(path, "SELECT name FROM sqlite_master LIMIT 1").catch(() => {
        throw failure("EIO");
      });
    throw error;
  });
  return z.string().optional().parse(row?.home);
}

// `data` is where Orca keeps its data there. Undefined when Orca changed how it says this.
export async function settingsThere(
  link: Pick<Link, "disk" | "query">,
  home: string,
  data: string,
  provider: Provider,
) {
  try {
    const settings = (await managed(link, data, provider))?.trim();
    if (!settings) return { home };
    return isAbsolute(settings) ? { home, settings } : undefined;
  } catch (error) {
    if (isMissing(error)) return { home };
    if (!isFormat(error)) throw error;
    return undefined;
  }
}

// What Orca wrote has another shape, or this computer cannot read a database.
const isFormat = (error: unknown) =>
  error instanceof SyntaxError ||
  error instanceof z.ZodError ||
  ["ENOSQLITE", "ESQLITE"].includes(codeOf(error) ?? "");
