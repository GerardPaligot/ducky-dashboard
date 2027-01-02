import { Dialog } from "@base-ui/react/dialog";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { inOrder } from "../../shared/roadmaps.ts";
import { roadmapPrompts as answer } from "../../shared/schema/roadmaps.ts";
import { Blanks } from "../components/NextSteps.tsx";
import { Empty } from "../components/ui.tsx";
import { read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";

type Props = { id: string };

function RoadmapPrompts({ id }: Props) {
  const { close, data, refresh } = useDucky();
  const roadmap = data.roadmaps?.find((r) => r.id === id);
  // The version of the card that the owner came from.
  const [opened] = useState(roadmap?.version);
  const version = roadmap?.version;
  const prompts = useQuery({
    // The card can get a newer version meanwhile.
    queryKey: ["roadmap-prompts", id, version],
    enabled: !!version,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    queryFn: ({ signal }) =>
      read("roadmap-prompts", answer, {
        values: { id },
        signal,
        failure: "Ducky could not read the prompts.",
      }),
  });
  const prepared = prompts.data?.version;
  useEffect(() => {
    if (prepared && prepared !== version) void refresh();
  }, [prepared]);
  if (!roadmap) return <Dialog.Title>This plan is gone</Dialog.Title>;
  return (
    <>
      <Dialog.Title>The prompts of this plan</Dialog.Title>
      <p>
        Each agent gets exactly this text. Ducky adds only what is marked, once
        it is known.
      </p>
      {prepared && prepared !== opened && (
        <p role="alert" className="waiting">
          The plan changed since its card showed it. These are the prompts of
          the new version. Read the card again before you approve.
        </p>
      )}
      {prompts.isPending && <Empty>Preparing the prompts…</Empty>}
      {prompts.error && (
        <p role="alert" className="failed">
          {prompts.error.message}{" "}
          <button className="inline-action" onClick={() => prompts.refetch()}>
            Try again
          </button>
        </p>
      )}
      {prompts.data &&
        inOrder(roadmap.steps).map(({ key, title }, i) => (
          <section key={key} className="prompts" aria-label={`Step ${i + 1}`}>
            <h3>
              Step {i + 1} · {title}
            </h3>
            {prompts.data.steps
              .find((s) => s.key === key)
              ?.prompts.map(({ title, prompt }, at) => (
                <details key={title} open={at === 0}>
                  <summary>
                    {title} <code>{prompt.length} characters</code>
                  </summary>
                  <pre className="whole">
                    <Blanks text={prompt} />
                  </pre>
                </details>
              )) ?? <p>This step is not in the new version.</p>}
          </section>
        ))}
      {prompts.data?.message && (
        <section aria-label="Message">
          <h3>Message to “{roadmap.message?.title}”</h3>
          <pre className="whole">{prompts.data.message}</pre>
        </section>
      )}
      <div className="flex justify-end">
        <button className="secondary" onClick={close}>
          Close
        </button>
      </div>
    </>
  );
}

export const roadmapPrompts: Popup<Props> = {
  className: "launch-form",
  Content: RoadmapPrompts,
};
