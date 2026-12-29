import { DatabaseSync } from "node:sqlite";
import { type PR } from "../../shared/schema/pulls.ts";

// What the code service does not always say about a pull request, and what the owner hid.
export function openPulls(path: string) {
  const db = new DatabaseSync(path);
  // `quietHidden` is the date of the last change when the owner hid it.
  db.exec(`
    CREATE TABLE IF NOT EXISTS pulls (
      url TEXT PRIMARY KEY, conflicts INTEGER, quietHidden TEXT
    ) STRICT;
  `);
  const read = db.prepare("SELECT * FROM pulls WHERE url=?");
  const stored = (pr: PR) => read.get(pr.url.toLowerCase());
  return {
    remember(prs: PR[]) {
      for (const pr of prs) {
        if (pr.conflicts === undefined) continue;
        const conflicts = Number(pr.conflicts);
        if (stored(pr)?.conflicts === conflicts) continue;
        db.prepare(
          "INSERT INTO pulls (url,conflicts) VALUES (?,?) ON CONFLICT(url) DO UPDATE SET conflicts=excluded.conflicts",
        ).run(pr.url.toLowerCase(), conflicts);
      }
    },
    // Returns copies, because the caches own the originals.
    complete: (prs: PR[]): PR[] =>
      prs.map((pr) => {
        const row = stored(pr);
        return {
          ...pr,
          conflicts:
            pr.conflicts ??
            (typeof row?.conflicts === "number" ? !!row.conflicts : undefined),
          conflictsUnsure:
            pr.conflicts === undefined && typeof row?.conflicts === "number"
              ? true
              : undefined,
          quietHidden: !!pr.updatedAt && row?.quietHidden === pr.updatedAt,
        };
      }),
    hide(url: string, updatedAt: string) {
      db.prepare(
        "INSERT INTO pulls (url,quietHidden) VALUES (?,?) ON CONFLICT(url) DO UPDATE SET quietHidden=excluded.quietHidden",
      ).run(url.toLowerCase(), updatedAt);
    },
    close: () => db.close(),
  };
}
