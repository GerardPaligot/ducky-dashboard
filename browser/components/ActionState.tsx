import { type useAction } from "../lib/runs.ts";

export const ActionState = ({
  action,
}: {
  action: ReturnType<typeof useAction>;
}) => (
  <>
    {action.isError && (
      <p className="failed" role="alert">
        {action.error.message}
      </p>
    )}
    {action.isPending && <p>Sending request…</p>}
  </>
);
