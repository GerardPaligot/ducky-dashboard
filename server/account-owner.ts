import { createHash } from "node:crypto";

// Who an account belongs to, to find the same one on another computer, where its ID is another
// one. A hash, so that the email goes no further.
export const ownerOf = (
  email?: string | null,
  organization?: string | null,
): string | undefined => {
  const known = email?.trim().toLowerCase();
  return known
    ? createHash("sha256")
        .update(JSON.stringify([known, organization ?? ""]))
        .digest("hex")
    : undefined;
};
