import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { folder } from "../testing/folder.ts";

type Spending = {
  id?: string;
  model?: string;
  at?: string;
  input?: number;
  output?: number;
  read?: number;
  written?: number;
  long?: number;
  fast?: boolean;
};

let made = 0;

const now = () => new Date().toISOString();

const line = (value: object) => JSON.stringify(value) + "\n";

// What Claude Code writes for one message, with a text that nobody may see. The model
// costs $1 for a million tokens of input and $5 for the output.
export const claudeLine = ({
  id = "msg-" + ++made,
  model = "claude-haiku-4-5",
  at = new Date().toISOString(),
  input = 0,
  output = 0,
  read = 0,
  written = 0,
  long = 0,
  fast,
}: Spending = {}) =>
  line({
    ...{ parentUuid: null, isSidechain: false, cwd: "/private/secret" },
    message: {
      ...{ id, model, type: "message", role: "assistant" },
      content: [{ type: "text", text: 'secret "type":"assistant"' }],
      usage: {
        ...{ input_tokens: input, output_tokens: output },
        cache_read_input_tokens: read,
        cache_creation_input_tokens: written + long,
        cache_creation: {
          ephemeral_5m_input_tokens: written,
          ephemeral_1h_input_tokens: long,
        },
        speed: fast ? "fast" : "standard",
      },
    },
    ...{ type: "assistant", timestamp: at },
  });

// What Claude Code writes when it made the conversation shorter.
export const claudeCompaction = ({
  id = "compact-" + ++made,
  at = now(),
} = {}) =>
  line({
    ...{ type: "system", subtype: "compact_boundary", uuid: id, timestamp: at },
    ...{ content: "secret", compactMetadata: { trigger: "auto" } },
  });

// Codex writes it in two lines, of which only the first one counts.
export const codexCompaction = ({ at = now() } = {}) =>
  line({ timestamp: at, type: "compacted", payload: { message: "secret" } }) +
  line({
    ...{ timestamp: at, type: "event_msg" },
    payload: { type: "context_compacted", text: "secret" },
  });

export const userLine = (text = "secret") =>
  line({ type: "user", message: { role: "user", content: text } });

export const codexHead = (id: string, more: object = {}) =>
  line({
    ...{ timestamp: new Date().toISOString(), ordinal: 0 },
    ...{ type: "session_meta", payload: { id, cwd: "/private", ...more } },
  });

export const codexModel = (model: string, ordinal = 1) =>
  line({
    ...{ timestamp: new Date().toISOString(), ordinal },
    ...{ type: "turn_context", payload: { cwd: "/private", model } },
  });

// The settings that Codex notes, such as the speed that the owner chose.
export const codexSettings = (service_tier?: string | null) =>
  line({
    ...{ timestamp: new Date().toISOString(), type: "event_msg" },
    payload: {
      type: "thread_settings_applied",
      thread_settings: { model: "sample-1", service_tier },
    },
  });

// `input` has what was read from the cache in it. `total` is that of the conversation.
export const codexUsage = (
  total: number,
  { input = 0, read = 0, output = 0 },
  { at = new Date().toISOString(), ordinal = 2 } = {},
) =>
  line({
    ...{ timestamp: at, ordinal, type: "event_msg" },
    payload: {
      type: "token_count",
      info: {
        total_token_usage: { total_tokens: total },
        last_token_usage: {
          ...{ input_tokens: input, cached_input_tokens: read },
          ...{ cache_write_input_tokens: 0, output_tokens: output },
        },
      },
    },
  });

// The folder of the owner, with the records of invented agents.
export function recordHome() {
  const home = folder("records");
  const claude = (session: string, inside?: string) =>
    join(
      ...[home, ".claude/projects/-private-app"],
      inside ? `${session}/subagents/${inside}.jsonl` : session + ".jsonl",
    );
  const codex = (thread: string, day = "2026/12/27") =>
    join(
      ...[home, ".codex/sessions", day],
      `rollout-${day.replaceAll("/", "-")}T10-00-00-${thread}.jsonl`,
    );
  const change =
    (write: typeof appendFileSync) =>
    (path: string, ...lines: string[]) => {
      mkdirSync(dirname(path), { recursive: true });
      write(path, lines.join(""));
    };
  return {
    ...{ home, claude, codex },
    add: change(appendFileSync),
    replace: change(writeFileSync),
    remove: (path: string) => rmSync(path),
  };
}
