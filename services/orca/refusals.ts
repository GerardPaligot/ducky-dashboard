import { z } from "zod";
import { NotStarted } from "../../server/orchestrators/index.ts";
import { WithoutChat, type NoChat } from "../../server/orchestrators/tools.ts";

const failed = z.object({
  error: z.object({ code: z.string(), message: z.string().optional() }),
});

// Why Orca refused. Its command then fails, with the reason in its output. Undefined when it
// gave none, so nobody knows what it did.
export function refusalOf(error: unknown) {
  try {
    const { stdout } = z.object({ stdout: z.string() }).parse(error);
    return failed.parse(JSON.parse(stdout)).error;
  } catch {
    return undefined;
  }
}

// In a refusal, and in the answer of a start that went to a terminal instead.
const noChats = new Map<string, NoChat>([
  ["agent_without_structured_session", "terminal"],
  ["structured_unsupported_on_host", "terminal"],
  ["structured_sessions_unavailable", "terminal"],
  ["chat_cannot_run_orca_commands", "terminal"],
  ["agent_cli_too_old", "old"],
  ["chat_runtime_not_installed", "runtime"],
]);

export const whyNoChat = (code?: string) => noChats.get(code ?? "");

// What a failed start says for sure: that nothing started. Any other failure stays as it is,
// because an agent may have started.
export function refusedStart(error: unknown) {
  const { code, message = "" } = refusalOf(error) ?? {};
  const why =
    whyNoChat(code) ??
    (/can't open as a chat here because/.test(message)
      ? "terminal"
      : undefined);
  if (why) return new WithoutChat(why);
  if (code === "capability_unsupported")
    return new NotStarted(
      "Orca cannot start this tool with this model. Choose its default model.",
    );
}
