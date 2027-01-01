import { DatabaseSync, StatementSync } from "node:sqlite";
import { type TestContext } from "node:test";
const section = '"The database" in .agents/docs/architecture.md#the-database';
const tablesIn = (sql: string, words: string) =>
  [...sql.matchAll(new RegExp(`\\b(?:${words})\\s+"?(\\w+)`, "gi"))]
    .map((m) => m[1])
    .filter((n) => n !== "json_each");
export function watchQueries(t: TestContext) {
  const reads = new Map<string, { sql: string; count: number }>();
  const again = new Map<string, number>();
  let total = 0;
  const wrote = (sql: string) => {
    const tables = tablesIn(sql, "INTO|UPDATE(?: OR \\w+)?|FROM|TABLE");
    for (const [key, { sql: read }] of reads)
      if (
        /^\s*ROLLBACK/i.test(sql) ||
        tables.some((n) => new RegExp(`\\b${n}\\b`).test(read))
      )
        reads.delete(key);
  };
  const isRead = (sql: string) => /^\s*SELECT/i.test(sql);
  for (const name of ["all", "get", "run"] as const) {
    const original = StatementSync.prototype[name] as (
      ...values: unknown[]
    ) => unknown;
    t.mock.method(
      StatementSync.prototype,
      name,
      function (this: StatementSync, ...values: unknown[]) {
        const sql = this.sourceSQL;
        if (isRead(sql)) {
          total++;
          const key = sql + JSON.stringify(values);
          const known = reads.get(key) ?? { sql, count: 0 };
          reads.set(key, known);
          if (++known.count > 1)
            again.set(tablesIn(sql, "FROM|JOIN").join(", "), known.count);
        } else if (!/^\s*PRAGMA/i.test(sql)) wrote(sql);
        return original.apply(this, values);
      },
    );
  }
  const { exec } = DatabaseSync.prototype;
  t.mock.method(
    DatabaseSync.prototype,
    "exec",
    function (this: DatabaseSync, sql: string) {
      wrote(sql);
      return exec.call(this, sql);
    },
  );
  return {
    start() {
      reads.clear();
      again.clear();
      total = 0;
    },
    total: () => total,
    problems: () =>
      [...again].map(
        ([list, count]) =>
          `The list ${list} was read ${count} times, and nothing changed it. Read ${section}.`,
      ),
  };
}
