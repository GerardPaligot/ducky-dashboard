import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { type Row } from "../../server/computers/link.ts";
import { requestStart } from "../../server/orchestrators/index.ts";

// One SELECT on Paseo's record of every conversation, on the computer that has it. It is only
// read.
export type Ask = (sql: string, values: SQLInputValue[]) => Promise<Row[]>;

export const askFile =
  (path: () => string): Ask =>
  async (sql, values) => {
    const db = new DatabaseSync(path(), { readOnly: true });
    try {
      return db.prepare(sql).all(...values) as Row[];
    } finally {
      db.close();
    }
  };

// Paseo calls an agent finished after a stop too. It adds metrics only to a turn
// that completed. Later it can still close old tool calls, in no turn, or repeat a
// warning in a new one.
export async function turnCompleted(ask: Ask, agentId: string) {
  const rows = await ask(
    `WITH rows AS (
        SELECT * FROM timeline_rows WHERE retired_by IS NULL AND scope_id =
          (SELECT id FROM timeline_scopes WHERE agent_id = ? AND subagent_id IS NULL)
      )
      SELECT 1 FROM rows AS done
      WHERE seq_start = (
        SELECT max(seq_start) FROM rows
        WHERE json_extract(row, '$.turnMetrics') IS NOT NULL
      ) AND NOT EXISTS (
        SELECT 1 FROM rows AS later WHERE later.seq_start > done.seq_start AND (
          later.item_type IN ('user_message', 'assistant_message', 'reasoning')
          OR (later.item_type != 'notification' AND later.turn_id IS NOT NULL
            AND later.turn_id IS NOT done.turn_id)
        )
      )`,
    [agentId],
  );
  return rows.length > 0;
}

// Without this history, or during a change of provider, `paseo logs` starts the
// agent to read its messages.
export const canReadAtRest = async (ask: Ask, agentId: string) =>
  (
    await ask(
      `SELECT 1 FROM timeline_scopes
      WHERE agent_id = ? AND subagent_id IS NULL AND provider_switch IS NULL`,
      [agentId],
    )
  ).length > 0;

// The message that began the last turn. Undefined when something else did, such as the end of
// a command in the background.
export async function askedLast(ask: Ask, agentId: string) {
  const [row] = await ask(
    `WITH rows AS (
        SELECT * FROM timeline_rows
        WHERE retired_by IS NULL AND turn_id IS NOT NULL AND scope_id =
          (SELECT id FROM timeline_scopes WHERE agent_id = ? AND subagent_id IS NULL)
      )
      SELECT item_type AS type, json_extract(row, '$.item.text') AS text FROM rows
      WHERE turn_id = (SELECT turn_id FROM rows ORDER BY seq_start DESC LIMIT 1)
      ORDER BY seq_start LIMIT 1`,
    [agentId],
  );
  return row?.type === "user_message" && typeof row.text === "string"
    ? row.text
    : undefined;
}

// How each conversation began. The CLI cuts the titles that it makes before the ID of a
// task, so this reads the start of the first request, and never a later message or the
// output of a tool.
export async function firstRequests(ask: Ask, agentIds: string[]) {
  const rows = await ask(
    `SELECT value AS id, (
      SELECT substr(json_extract(row, '$.item.text'), 1, ${requestStart})
      FROM timeline_rows
      WHERE scope_id = (SELECT id FROM timeline_scopes WHERE agent_id = value AND subagent_id IS NULL)
        AND retired_by IS NULL AND item_type = 'user_message'
      ORDER BY seq_start LIMIT 1
    ) AS prefix FROM json_each(?)`,
    [JSON.stringify(agentIds)],
  );
  return new Map(
    rows.flatMap(({ id, prefix }): [string, string][] =>
      typeof prefix === "string" ? [[String(id), prefix]] : [],
    ),
  );
}
