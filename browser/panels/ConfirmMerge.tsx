import { Dialog } from "@base-ui/react/dialog";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { IntoRed } from "../components/Merge.tsx";
import { MergeOverlaps } from "../components/Overlaps.tsx";
import { ProofBeforeMerge } from "../components/ProofList.tsx";
import { FirstScreenshots } from "../components/Screenshots.tsx";
import { StartsAfter } from "../components/TaskPlans.tsx";
import { Status } from "../components/ui.tsx";
import { client, holding, isHeld } from "../lib/client.ts";
import { read, Refused, send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";
import { unresolvedLabel } from "../lib/labels.ts";
import { type Popup } from "../lib/popup.ts";
import { label, prEntry, type Entry } from "../lib/work.ts";
import { codeNameAt, prAgents, repositoryOf } from "../../shared/links.ts";
import {
  mergeOffer,
  type MergeMethod,
  type MergeOffer,
  type MergeRequest,
} from "../../shared/schema/merges.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { tasksOf } from "../../services/index.ts";

const unconfirmed =
  "Ducky did not answer, so the merge is not confirmed. Check it again.";

const methodNames: Record<MergeMethod, string> = {
  merge: "Create a merge commit",
  squash: "Squash and merge",
  rebase: "Rebase and merge",
};

// The pull request when the form opened, and the panel to return to.
type Props = { pr: PR; source?: Entry };

function ConfirmMerge({ pr, source }: Props) {
  const { close, data, finish, notify, projectId, refresh, report, worktrees } =
    useDucky();
  const gone = useGone();
  const name = label(prEntry(pr), data);
  const reading = useQuery<MergeOffer>({
    queryKey: ["merge", pr.url, projectId],
    // Read once, so the commit on screen is the one that is sent.
    enabled: (query) => !query.state.data,
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      read(
        "/api/merge?" +
          new URLSearchParams({
            url: pr.url,
            ...(projectId && { project: projectId }),
          }),
        mergeOffer,
        { signal },
      ),
  });
  const offer = reading.data;
  const merging = useMutation({
    mutationKey: holding("merge"),
    retry: false,
    mutationFn: async (request: MergeRequest) => {
      try {
        await send("/api/merge", request, unconfirmed);
      } catch (error) {
        throw error instanceof Refused ? error : new Error(unconfirmed);
      }
    },
    onSuccess(_, { projectId }) {
      // The merge closes its issue, which then leaves the overview.
      const back =
        source?.kind === "Task" &&
        !offer!.closes.some(
          ({ id }) => id.toLowerCase() === source.value.id.toLowerCase(),
        );
      if (!gone.current)
        finish(back ? { kind: "inspect", entry: source } : undefined);
      report("Merged " + name);
      const project = data.projects?.find((p) => p.id === projectId);
      const isOwn = project?.repository.toLowerCase() === repositoryOf(pr.url);
      worktrees.merged(pr.url, name, isOwn ? project : undefined);
    },
    onError(error) {
      if (gone.current) notify(error.message, true);
    },
    onSettled: () => {
      void refresh();
      void client.invalidateQueries({ queryKey: ["task"] });
    },
  });
  const [choice, setChoice] = useState<MergeMethod>();
  const method =
    choice && offer?.methods.includes(choice) ? choice : offer?.preferred;
  const { isPending: busy } = merging;
  const checking = reading.isFetching;
  const error = merging.error ?? reading.error;
  return (
    <>
      <Dialog.Title>Merge {name}</Dialog.Title>
      <p>{offer?.title ?? pr.title}</p>
      {offer && (
        <>
          <Facts pr={pr} offer={offer} />
          <IntoRed pr={pr} into={offer.base} />
          <MergeOverlaps pr={pr} />
          <StartsAfter
            entry={prEntry(pr)}
            completes={offer.closes.map(({ id }) => id)}
            confirming
          />
          <FirstScreenshots url={pr.url} head={offer.head} />
          {offer.methods.length > 1 ? (
            <fieldset disabled={busy || checking}>
              <legend>Method</legend>
              {offer.methods.map((option) => (
                <label key={option}>
                  <input
                    type="radio"
                    name="method"
                    checked={option === method}
                    onChange={() => setChoice(option)}
                  />
                  {methodNames[option]}
                </label>
              ))}
            </fieldset>
          ) : (
            <div className="line">
              <span>Method</span>
              <span>{methodNames[offer.preferred]}</span>
            </div>
          )}
          <p>
            {offer.deletesBranch
              ? `${codeNameAt(pr.url)} deletes the branch.`
              : "The branch stays."}{" "}
            Its worktrees stay until you remove them. After the merge, Ducky
            offers to do it when it is safe.
          </p>
        </>
      )}
      {!offer && checking && (
        <p className="muted">Reading {codeNameAt(pr.url)}…</p>
      )}
      {error && !checking && (
        <p role="alert" className="failed">
          {error.message}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        {error || checking ? (
          <button
            className="primary"
            disabled={checking}
            onClick={() => {
              merging.reset();
              void reading.refetch();
            }}
          >
            {checking ? "Checking…" : "Check again"}
          </button>
        ) : (
          <button
            className="primary"
            disabled={!offer || busy}
            onClick={() => {
              if (!isHeld("merge"))
                merging.mutate({
                  url: pr.url,
                  head: offer!.head,
                  base: offer!.base,
                  method: method!,
                  projectId,
                });
            }}
          >
            {busy ? "Merging…" : "Merge"}
          </button>
        )}
      </div>
    </>
  );
}

// What the code service said about it, and which agents are not done with it.
function Facts({ pr, offer }: { pr: PR; offer: MergeOffer }) {
  const { data } = useDucky();
  const { base, closes, commits, files, unresolved } = offer;
  const comments = unresolvedLabel({ ...pr, unresolved });
  const agents = (prAgents(data).get(pr.url) ?? []).filter((a) =>
    ["running", "waiting"].includes(a.status),
  );
  const repository = repositoryOf(pr.url) + "#";
  const stays = [pr.taskId, ...(pr.taskIds ?? [])].find(
    (id) => id && !tasksOf(id).closedByMerge,
  );
  const { proof } =
    data.workflows?.runs.find(
      (r) => r.pull?.url.toLowerCase() === pr.url.toLowerCase(),
    ) ?? {};
  return (
    <>
      <div className="line">
        <span>Into</span>
        <code>{base}</code>
      </div>
      <div className="line">
        <span>Commits</span>
        <span>{commits}</span>
      </div>
      <div className="line">
        <span>Changed files</span>
        <span>{files}</span>
      </div>
      {proof && <ProofBeforeMerge proof={proof} head={offer.head} />}
      {closes.map(({ id, title }) => (
        <div className="line" key={id}>
          <span>Closes</span>
          <span>
            {id.toLowerCase().startsWith(repository)
              ? id.slice(repository.length - 1)
              : id}{" "}
            {title}
          </span>
        </div>
      ))}
      {!closes.length && <div className="line">Closes no issue</div>}
      {comments && <div className="line waiting">{comments}</div>}
      {agents.map((agent) => (
        <div className="line" key={agent.id}>
          <span className="break-anywhere">{agent.title}</span>
          <Status tone={agent.status}>{agent.status}</Status>
        </div>
      ))}
      {agents.length > 0 && (
        <p className="waiting">
          {agents.length === 1 ? "This agent is" : "These agents are"} not done.
          The merge leaves out what is not pushed yet.
        </p>
      )}
      {stays && <p>Its {tasksOf(stays).words.untitled} stays open.</p>}
    </>
  );
}

export const merge: Popup<Props> = {
  className: "project-form merge-form",
  origin: ({ source }) => source,
  Content: ConfirmMerge,
};
