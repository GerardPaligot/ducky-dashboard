import { Send } from "lucide-react";
import { ActButton } from "./ui.tsx";
import { useKept } from "../lib/forms.ts";
import { reasonLimit } from "../../shared/schema/checks.ts";

// What the owner wants to change in a design, in a message to who wrote it.
export function AskForChanges({
  advice = "",
  off,
  designer,
  disabled,
  send,
}: {
  // What the Chief of Staff suggests. The owner can change it.
  advice?: string;
  // Why a click keeps it off.
  off?: string;
  designer: string;
  disabled: boolean;
  send: (requestId: string, text: string) => void;
}) {
  const [text, write] = useKept("text", advice, { text: true });
  // A retry must never send the same words twice.
  const [requestIds] = useKept("requestIds", () => new Map<string, string>(), {
    once: true,
  });
  const words = text.trim();
  function submit() {
    if (!requestIds.has(words)) requestIds.set(words, crypto.randomUUID());
    send(requestIds.get(words)!, words);
  }
  return (
    <details className="ask-changes" open={!!advice}>
      <summary>Ask for changes</summary>
      <label>
        What should {designer} change?
        <textarea
          value={text}
          maxLength={reasonLimit}
          onChange={(e) => write(e.target.value)}
        />
      </label>
      <ActButton
        className="secondary"
        disabled={disabled || !words}
        off={off}
        onClick={submit}
      >
        <Send />
        Send to {designer}
      </ActButton>
    </details>
  );
}
