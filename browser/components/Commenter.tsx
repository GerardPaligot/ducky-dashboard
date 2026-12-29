import { codeName } from "../../services/index.ts";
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

// The same, in the sentence that says who posts.
const readersInShort: Record<Commenter["audience"], string> = {
  public: "everyone can read them",
  internal:
    "everyone in the enterprise that owns this repository can read them",
  private: "only people with access to this repository can read them",
};

// The account that would post the comments, and who can read them.
export const useCommenter = (projectId: string | undefined, enabled: boolean) =>
  useCommenterAt(
    `/api/projects/${projectId}/commenter`,
    enabled && !!projectId,
  );

// The same for a folder, also before it is in Ducky.
export const useFolderCommenter = (path: string, enabled: boolean) =>
  useCommenterAt(
    "/api/folder/commenter?path=" + encodeURIComponent(path),
    enabled,
  );

function useCommenterAt(address: string, enabled: boolean) {
  const poster = useQuery({
    enabled,
    queryKey: ["commenter", address],
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) => read(address, commenter, { signal }),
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
  short,
}: ReturnType<typeof useCommenter> & { short?: boolean }) =>
  comments && short ? (
    <p>
      Reviews are posted as {comments.account}, and{" "}
      {readersInShort[comments.audience]}.
    </p>
  ) : comments ? (
    <p>
      {comments.account} will post the comments on {codeName()}.{" "}
      {readers[comments.audience]}
    </p>
  ) : poster.isFetching ? (
    <small role="status">Checking your {codeName()} account…</small>
  ) : (
    <p role="alert">
      {poster.error?.message ?? unreadCommenter()}{" "}
      <button className="inline-action" onClick={() => poster.refetch()}>
        Retry
      </button>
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
    Post the review on {codeName()}
  </label>
);
