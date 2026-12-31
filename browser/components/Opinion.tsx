import { ActButton } from "./ui.tsx";
import { Copy, Send, Square } from "lucide-react";
import { useRef, useState } from "react";
import { isOpen } from "../../shared/designs.ts";
import {
  type DesignDetail,
  type DesignRequest,
  type ShownDesign,
} from "../../shared/schema/designs.ts";
import { useKept } from "../lib/forms.ts";
import { useCopy } from "../lib/copy.ts";
import { useDucky } from "../lib/ducky.ts";
import { age, designEntry } from "../../shared/state/work.ts";
import { AgentLink } from "./AgentLink.tsx";
import { BotTag } from "./BotTag.tsx";
import { Folded, Text } from "./DesignText.tsx";

// What a teammate thinks of a design, and how it reaches the designer.
export function Opinion({
  design,
  opinion,
  read,
  version,
  designer,
  off,
  send,
}: {
  design: ShownDesign;
  opinion: NonNullable<ShownDesign["opinion"]>;
  // Its text, once the page has it.
  read: DesignDetail["opinion"];
  // The version of the design that matters now: the one on screen, or the approved one.
  version?: string;
  designer: string;
  // Why a click keeps the buttons off.
  off?: string;
  send: (request: Extract<DesignRequest, { type: "send" }>) => unknown;
}) {
  const { data, show } = useDucky();
  const { by, sentAt, state } = opinion;
  const bot = data.bots?.find((b) => b.id === by.botId);
  const name = bot?.name ?? "The teammate";
  const agent = data.agents.find((a) => a.id === by.agentId);
  const open = isOpen(design);
  // It can still work when it is too late, and the owner then has to look at it.
  const isAtWork =
    state?.kind === "working" ||
    (state?.kind === "missing" &&
      ["running", "waiting"].includes(agent?.status ?? ""));
  const copy = useCopy("Opinion copied");
  // A retry must never send the same opinion twice.
  const [requestIds] = useKept("opinionIds", () => new Map<string, string>(), {
    once: true,
  });
  // The text that the owner is about to send. Another one needs another click.
  const [asked, ask] = useState<string>();
  const opener = useRef<HTMLButtonElement>(null);
  if (!state || (!open && state.kind !== "ready")) return null;
  const text = state.kind === "ready" ? read?.text : undefined;
  const sendable = open && !sentAt && !!read && !read.unsendable;
  const confirming = sendable && asked === read.version;
  function confirm() {
    const { version, message } = read!;
    if (!requestIds.has(version)) requestIds.set(version, crypto.randomUUID());
    const requestId = requestIds.get(version)!;
    send({ type: "send", id: design.id, requestId, version, message });
    ask(undefined);
    opener.current?.focus();
  }
  return (
    <section className="opinion" aria-label="Second opinion">
      <h4>Second opinion</h4>
      <p className="written">
        {state.kind === "ready" && <span>Written by</span>}
        {bot ? <BotTag bot={bot} /> : name}
      </p>
      {state.kind === "working" && (
        <p>
          {state.unread
            ? `Ducky cannot check ${name} now. You cannot approve the design until it can.`
            : `You cannot approve the design while ${name} works in its worktree.`}
        </p>
      )}
      {state.kind === "missing" && (
        <p className={state.failed ? "failed" : "waiting"}>{state.reason}</p>
      )}
      {isAtWork && agent && (
        <div className="design-actions empty:hidden">
          {agent.canStop && (
            <button
              className="secondary"
              onClick={() =>
                show({ kind: "stop", agent, from: designEntry(design) })
              }
            >
              <Square />
              Stop {name}
            </button>
          )}
          <AgentLink agent={agent} name={name} />
        </div>
      )}
      {state.kind === "ready" && state.failed && (
        <p className="failed">
          Its run failed, so this opinion may not be complete.
        </p>
      )}
      {state.kind === "ready" && version && version !== opinion.version && (
        <p className="waiting">It is about an earlier version of the design.</p>
      )}
      {text && (
        <>
          {open ? (
            <Text>{text}</Text>
          ) : (
            <Folded title="Read the second opinion">
              <Text>{text}</Text>
            </Folded>
          )}
          <div className="design-actions">
            <button className="secondary" onClick={() => copy(text)}>
              <Copy />
              Copy the opinion
            </button>
            {sendable && (
              <ActButton
                ref={opener}
                className="secondary"
                aria-expanded={confirming}
                off={off}
                onClick={() => ask(confirming ? undefined : read.version)}
              >
                <Send />
                Send to {designer}
              </ActButton>
            )}
          </div>
          {sentAt && (
            <p>
              Sent to {designer} · {age(sentAt)}
            </p>
          )}
          {open && !sentAt && read?.unsendable && (
            <p className="waiting">{read.unsendable}</p>
          )}
        </>
      )}
      {confirming && (
        <div role="alertdialog" aria-label={"Send to " + designer}>
          <p>{designer} receives this message, and can change the design.</p>
          <pre className="whole">{read.message}</pre>
          <div className="design-actions">
            <button
              autoFocus
              className="secondary"
              onClick={() => {
                ask(undefined);
                opener.current?.focus();
              }}
            >
              Cancel
            </button>
            <ActButton className="primary" off={off} onClick={confirm}>
              Send
            </ActButton>
          </div>
        </div>
      )}
    </section>
  );
}
