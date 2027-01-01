import { openDatabase, type At } from "./database.ts";
import { type PR } from "../../shared/schema/pulls.ts";

// What the code service does not always say about a pull request, and what the owner hid.
export function openPulls(path: At) {
  const db = openDatabase(path);
  // `quietHidden` is the date of the last change when the owner hid it.
  db.exec(`
    CREATE TABLE IF NOT EXISTS pulls (
      url TEXT PRIMARY KEY, conflicts INTEGER, quietHidden TEXT
    ) STRICT;
  `);
  // Read once, because each refresh asks for every pull request.
  const rows = new Map(
    db
      .prepare("SELECT * FROM pulls")
      .all()
      .map((row) => [
        String(row.url),
        { conflicts: row.conflicts, quietHidden: row.quietHidden },
      ]),
  );
  const stored = (pr: PR) => rows.get(pr.url.toLowerCase());
  const keep = (
    url: string,
    column: "conflicts" | "quietHidden",
    value: number | string,
  ) => {
    const key = url.toLowerCase();
    const row = rows.get(key) ?? { conflicts: null, quietHidden: null };
    if (row[column] === value) return;
    db.prepare(
      `INSERT INTO pulls (url,${column}) VALUES (?,?) ON CONFLICT(url) DO UPDATE SET ${column}=excluded.${column}`,
    ).run(key, value);
    rows.set(key, { ...row, [column]: value });
  };
  return {
    remember(prs: PR[]) {
      for (const pr of prs)
        if (pr.conflicts !== undefined)
          keep(pr.url, "conflicts", Number(pr.conflicts));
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
              : pr.conflictsUnsure,
          quietHidden: !!pr.updatedAt && row?.quietHidden === pr.updatedAt,
        };
      }),
    hide(url: string, updatedAt: string) {
      keep(url, "quietHidden", updatedAt);
    },
    close: () => db.close(),
  };
}
