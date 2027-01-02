import { codeOf } from "../../services/index.ts";
import { repositoryOf } from "../links.ts";
import { type Entry } from "./work.ts";

// What the field of a run says before the owner writes there.
export function firstWords(entry?: Entry) {
  if (entry?.kind !== "PR") return "";
  const { headRefOid, url } = entry.value;
  return `Review ${url}${headRefOid ? " at " + headRefOid : ""} using ${codeOf(repositoryOf(url)).command}.`;
}
