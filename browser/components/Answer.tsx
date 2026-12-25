import { useMutation, useQuery } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type Agent } from "../../shared/schema/agents.ts";
import { agentAnswer, type AgentAnswer } from "../../shared/schema/answers.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { Markdown } from "./Markdown.tsx";

// In pixels. The style of a shortened message has the same height.
const shortHeight = 320;

function Message({ text }: { text: string }) {
  const content = useRef<HTMLDivElement>(null);
  const [all, setAll] = useState(false);
  const [long, setLong] = useState(false);
  // A phone that turns changes the height of the same text.
  useEffect(() => {
    const observer = new ResizeObserver(([{ contentRect }]) =>
      setLong(contentRect.height > shortHeight),
    );
    observer.observe(content.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <>
      <div className={"answer" + (all ? "" : long ? " short cut" : " short")}>
        <div ref={content}>
          <Markdown text={text} />
        </div>
      </div>
      {long && (
        <button
          className="secondary"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? "Show less" : "Show all"}
        </button>
      )}
    </>
  );
}

export function Answer({ agent }: { agent: Agent }) {
  const { notify, readAt, report } = useDucky();
  const { id, status, updatedAt } = agent;
  const tool = orchestratorNames[agent.orchestrator];
  const working = status === "running" || status === "waiting";
  const answer = useQuery<AgentAnswer>({
    // An agent that works is read again after each refresh.
    queryKey: ["answer", id, status, updatedAt, working && readAt],
    placeholderData: (old) => old,
    retry: false,
    // Keep nothing once the panel is closed.
    gcTime: 0,
    queryFn: ({ signal }) =>
      read("/api/answer?" + new URLSearchParams({ id }), agentAnswer, {
        signal,
        failure: "Cannot read the answer.",
      }),
  });
  const text = answer.data?.text;
  const copying = useMutation({
    mutationFn: (value: string) => navigator.clipboard.writeText(value),
    onSuccess: () => report("Answer copied"),
    onError: () => notify("This browser did not allow the copy.", true),
  });
  // A failure or a partial read still shows, because a message may exist.
  if (answer.isSuccess && !text && answer.data.whole) return null;
  return (
    <section>
      <h2>
        Last message
        {text && (
          <button
            className="textbtn ml-auto"
            onClick={() => copying.mutate(text)}
          >
            <Copy /> Copy
          </button>
        )}
      </h2>
      {answer.isPending ? (
        <p className="muted">Reading the answer…</p>
      ) : answer.isError ? (
        <>
          <p role="alert" className="failed">
            {answer.error.message}
          </p>
          <button
            className="secondary"
            disabled={answer.isFetching}
            onClick={() => answer.refetch()}
          >
            Try again
          </button>
        </>
      ) : (
        <>
          {text && answer.data.working && (
            <p className="muted">
              The agent has not finished, so this is not its final answer.
            </p>
          )}
          {text && <Message text={text} />}
          {!answer.data.whole && (
            <p className="muted">
              {text
                ? `${tool} may have left out a part of this message.`
                : `${tool} gave only a part of the conversation, without an answer.`}{" "}
              Open the agent in {tool} to read all of it.
            </p>
          )}
        </>
      )}
    </section>
  );
}
