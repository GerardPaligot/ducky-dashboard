import { useQuery } from "@tanstack/react-query";
import { unreadCommenter } from "../../shared/launch.ts";
import { commenter, type Commenter } from "../../shared/schema/comments.ts";
import { read } from "../lib/connection.ts";

const readers: Record<Commenter["audience"], string> = {
  public: "Everyone can read them, because this repository is public.",
  internal:
    "Everyone in the enterprise that owns this repository can read them.",
  private: "Only people with access to this repository can read them.",
};

// The GitHub account that would post the comments, and who can read them.
export function useCommenter(projectId: string | undefined, enabled: boolean) {
  const poster = useQuery({
    enabled: enabled && !!projectId,
    queryKey: ["commenter", projectId],
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      read(`/api/projects/${projectId}/commenter`, commenter, { signal }),
  });
  return {
    poster,
    comments:
      enabled && !poster.isFetching && !poster.isError
        ? poster.data
        : undefined,
  };
}

export const CommenterNote = ({
  comments,
  poster,
}: ReturnType<typeof useCommenter>) =>
  comments ? (
    <p>
      {comments.account} will post the comments on GitHub.{" "}
      {readers[comments.audience]}
    </p>
  ) : poster.isFetching ? (
    <small role="status">Checking your GitHub account…</small>
  ) : (
    <p role="alert">
      {poster.error?.message ?? unreadCommenter}{" "}
      <button onClick={() => poster.refetch()}>Retry</button>
    </p>
  );

export const CommentsOption = ({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
}) => (
  <label className="related-option">
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
    />
    Post comments on GitHub
  </label>
);
