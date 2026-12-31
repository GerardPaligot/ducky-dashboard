import { Dialog } from "@base-ui/react/dialog";
import { useMutation } from "@tanstack/react-query";
import { AccountReason } from "../components/Accounts.tsx";
import { useDucky } from "../lib/ducky.ts";
import { toolEntries, type MissingTool } from "../lib/missingTools.ts";
import { pageHash } from "../lib/navigation.ts";
import { type Popup } from "../lib/popup.ts";
import { checkTool } from "../lib/tools.ts";

// The tool when the card was opened.
type Props = { asked: MissingTool };

function MissingToolDialog({ asked }: Props) {
  const { data } = useDucky();
  const checking = useMutation({
    mutationFn: () => checkTool(asked.tool),
  });
  // The work of every project, also from the page of one of them.
  const now = toolEntries(data).find((e) => e.value.id === asked.id)?.value;
  const { detail, items, title } = now ?? asked;
  const { computer: _, account, ...tool } = asked.tool;
  const isBack = !now || (checking.isSuccess && !checking.data);
  return (
    <>
      <Dialog.Title>{title}</Dialog.Title>
      {isBack ? (
        <p role="status">
          {title} is back. What waits for it goes on by itself.
        </p>
      ) : (
        <p className="waiting" role="status">
          <AccountReason wanted={account ? { ...tool, account } : undefined}>
            {checking.data ?? detail}
          </AccountReason>
        </p>
      )}
      {account && !isBack && (
        <p>
          You can allow another account of that computer in{" "}
          <a className="inline-link" href={pageHash("Settings")}>
            Settings
          </a>
          , under Computers.
        </p>
      )}
      <h3>What waits</h3>
      <ul className="list-disc pl-5" aria-label="What waits">
        {items.map(({ item, title }, i) => (
          <li key={item + i} className="wrap-anywhere">
            {title}
          </li>
        ))}
      </ul>
      {!isBack && (
        <button
          className="primary"
          disabled={checking.isPending}
          onClick={() => checking.mutate()}
        >
          {checking.isPending ? "Checking…" : "Check again"}
        </button>
      )}
      {checking.error && (
        <p role="alert" className="failed">
          {checking.error.message}
        </p>
      )}
    </>
  );
}

export const missingTool: Popup<Props> = { Content: MissingToolDialog };
