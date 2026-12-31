import { Star } from "lucide-react";
import { useDucky } from "../lib/ducky.ts";
import { fullName, type ProjectCard } from "../../shared/state/projects.ts";
import { useStar } from "../lib/stars.ts";

export function StarButton({ card }: { card: ProjectCard }) {
  const { data } = useDucky();
  const change = useStar();
  const starred = !!data.starred?.includes(card.id);
  const label = (starred ? "Remove the star from " : "Star ") + fullName(card);
  return (
    <button
      className={starred ? "star starred" : "star"}
      aria-label={label}
      title={label}
      onClick={() =>
        change({ projectId: card.id, starred: !starred }, fullName(card))
      }
    >
      <Star />
    </button>
  );
}
