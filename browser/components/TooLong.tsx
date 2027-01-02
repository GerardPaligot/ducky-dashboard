import { type Asking } from "../lib/prompts.ts";

export const isTooLong = ({ prompts }: Pick<Asking, "prompts">) =>
  prompts.some((p) => p.excess > 0);

export function TooLong({ prompts }: Pick<Asking, "prompts">) {
  const excess = prompts.at(0)?.excess ?? 0;
  return (
    excess > 0 && (
      <p role="alert" className="failed">
        The prompt is {excess} {excess === 1 ? "character" : "characters"} too
        long. Shorten your instructions, or those of the bot.
      </p>
    )
  );
}
