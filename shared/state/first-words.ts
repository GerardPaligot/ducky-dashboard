import { codeOf } from "../../services/index.ts";
import { repositoryOf } from "../links.ts";
import { type PR } from "../schema/pulls.ts";

// What the field of a run on a pull request says before the owner writes there.
export const firstWords = ({
  headRefOid,
  url,
}: Pick<PR, "headRefOid" | "url">) =>
  `Review ${url}${headRefOid ? " at " + headRefOid : ""} using ${codeOf(repositoryOf(url)).command}.`;
