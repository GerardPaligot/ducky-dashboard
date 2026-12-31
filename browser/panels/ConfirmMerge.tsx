import { Dialog } from "@base-ui/react/dialog";
import { useQuery } from "@tanstack/react-query";
import { FormNote } from "../components/ClickNotes.tsx";
import { IntoRed } from "../components/Merge.tsx";
import { MergeOverlaps } from "../components/Overlaps.tsx";
import { ProofBeforeMerge } from "../components/ProofList.tsx";
import { FirstScreenshots } from "../components/Screenshots.tsx";
import { StartsAfter } from "../components/TaskPlans.tsx";
import { ActButton, Reason, Status } from "../components/ui.tsx";
import { onPull, overPull, useClick, useOff } from "../lib/clicking.ts";
import { read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useForm, useKept } from "../lib/forms.ts";
import { unresolvedLabel } from "../../shared/state/labels.ts";
import { type Popup } from "../lib/popup.ts";
import { label, prEntry, type Entry } from "../../shared/state/work.ts";
import { codeNameAt, prAgents, repositoryOf } from "../../shared/links.ts";
import {
  mergeOffer,
  type MergeMethod,
  type MergeOffer,
} from "../../shared/schema/merges.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { tasksOf } from "../../services/index.ts";

const methodNames: Record<MergeMethod, string> = {
  merge: "Create a merge commit",
  squash: "Squash and merge",
  rebase: "Rebase and merge",
};

// The pull request when the form opened, and the panel to return to.
type Props = { pr: PR; source?: Entry };

function ConfirmMerge({ pr, source }: Props) {
  const { close, data, finish, projectId, pulls, shown, worktrees } =
    useDucky();
  const act = useClick();
  const form = useForm();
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
  const [choice, setChoice] = useKept<MergeMethod | undefined>(
    "choice",
    undefined,
  );
  const on = onPull(pr, shown);
  const over = overPull(pr, pulls);
  const off = useOff([...on, ...over]);
  function send() {
    const { base, closes, head } = offer!;
    const accepted = act({
      ...{ kind: "merge", title: name, on, off: over, form },
      request: { url: pr.url, head, base, method: method!, projectId },
      again: { kind: "merge", pr, source },
      said() {
        const project = data.projects?.find((p) => p.id === projectId);
        const isOwn =
          project?.repository.toLowerCase() === repositoryOf(pr.url);
        worktrees.merged(pr.url, name, isOwn ? project : undefined);
        return "Merged " + name;
      },
    });
    if (!accepted) return;
    // The merge closes its issue, which then leaves the overview.
    const back =
      source?.kind === "Task" &&
      !closes.some(
        ({ id }) => id.toLowerCase() === source.value.id.toLowerCase(),
      );
    finish(back ? { kind: "inspect", entry: source } : undefined);
  }
  const method =
    choice && offer?.methods.includes(choice) ? choice : offer?.preferred;
  const checking = reading.isFetching;
  const { error } = reading;
  return (
    <>
      <Dialog.Title>Merge {name}</Dialog.Title>
      <p>{offer?.title ?? pr.title}</p>
      <FormNote />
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
            <fieldset disabled={checking}>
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
      <Reason>{off}</Reason>
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        {error || checking ? (
          <button
            className="primary"
            disabled={checking}
            onClick={() => void reading.refetch()}
          >
            {checking ? "Checking…" : "Check again"}
          </button>
        ) : (
          <ActButton
            className="primary"
            disabled={!offer}
            off={off}
            onClick={send}
          >
            Merge
          </ActButton>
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
  form: ({ pr }) => "merge:" + pr.url,
  renew: ({ pr, ...props }, { prs }) => ({
    ...props,
    pr: prs.find((p) => p.url === pr.url) ?? pr,
  }),
  Content: ConfirmMerge,
};
