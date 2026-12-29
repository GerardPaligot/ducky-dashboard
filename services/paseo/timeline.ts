import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { requestStart } from "../../server/orchestrators/index.ts";

// Paseo's local record of every conversation. It is only read.
export const openTimeline = () =>
  new DatabaseSync(
    join(process.env.PASEO_HOME || join(homedir(), ".paseo"), "paseo.db"),
    { readOnly: true },
  );

// Paseo calls an agent finished after a stop too. It adds metrics only to a turn
// that completed. Later it can still close old tool calls, in no turn, or repeat a
// warning in a new one.
export function turnCompleted(db: DatabaseSync, agentId: string) {
  return !!db
    .prepare(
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
    )
    .get(agentId);
}

// Without this history, or during a change of provider, `paseo logs` starts the
// agent to read its messages.
export const canReadAtRest = (db: DatabaseSync, agentId: string) =>
  !!db
    .prepare(
      `SELECT 1 FROM timeline_scopes
      WHERE agent_id = ? AND subagent_id IS NULL AND provider_switch IS NULL`,
    )
    .get(agentId);

// The message that began the last turn. Undefined when something else did, such as the end of
// a command in the background.
export function askedLast(db: DatabaseSync, agentId: string) {
  const row = db
    .prepare(
      `WITH rows AS (
        SELECT * FROM timeline_rows
        WHERE retired_by IS NULL AND turn_id IS NOT NULL AND scope_id =
          (SELECT id FROM timeline_scopes WHERE agent_id = ? AND subagent_id IS NULL)
      )
      SELECT item_type AS type, json_extract(row, '$.item.text') AS text FROM rows
      WHERE turn_id = (SELECT turn_id FROM rows ORDER BY seq_start DESC LIMIT 1)
      ORDER BY seq_start LIMIT 1`,
    )
    .get(agentId);
  return row?.type === "user_message" && typeof row.text === "string"
    ? row.text
    : undefined;
}

// How each conversation began. The CLI cuts the titles that it makes before the ID of a
// task, so this reads the start of the first request, and never a later message or the
// output of a tool.
export function firstRequests(db: DatabaseSync, agentIds: string[]) {
  const first = db.prepare(`
    SELECT substr(json_extract(row, '$.item.text'), 1, ${requestStart}) AS prefix
    FROM timeline_rows
    WHERE scope_id = (SELECT id FROM timeline_scopes WHERE agent_id = ? AND subagent_id IS NULL)
      AND retired_by IS NULL AND item_type = 'user_message'
    ORDER BY seq_start LIMIT 1`);
  return new Map(
    agentIds.flatMap((id): [string, string][] => {
      const prefix = first.get(id)?.prefix;
      return typeof prefix === "string" ? [[id, prefix]] : [];
    }),
  );
}
