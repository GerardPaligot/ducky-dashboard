export const TooLong = ({ length, limit }: { length: number; limit: number }) =>
  length > limit && (
    <p role="alert" className="failed">
      The prompt is {length - limit}{" "}
      {length - limit === 1 ? "character" : "characters"} too long. Shorten your
      instructions, or those of the bot.
    </p>
  );
