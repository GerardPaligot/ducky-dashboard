import { type StarRequest } from "../../shared/schema/stars.ts";
import { useClick } from "./clicking.ts";

// Adds or removes a star. The last click wins, so they go one after the other.
export function useStar() {
  const act = useClick();
  return (request: StarRequest, title: string) =>
    act({ kind: "star", request, title, scope: "star" });
}
