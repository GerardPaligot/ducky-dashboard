import { createHash } from "node:crypto";
import { type Provider } from "../shared/schema/tools.ts";

// One email can have several accounts of these, one in each organization.
const inOrganizations: Provider[] = ["claude", "codex"];

// Who an account belongs to, to find the same one on another computer, where its ID is another
// one. A hash, so that the email goes no further. Undefined when nobody can tell.
export const ownerOf = (
  provider: Provider,
  email?: string | null,
  organization?: string | null,
): string | undefined => {
  const known = email?.trim().toLowerCase();
  return known && (organization || !inOrganizations.includes(provider))
    ? createHash("sha256")
        .update(JSON.stringify([known, organization ?? ""]))
        .digest("hex")
    : undefined;
};
