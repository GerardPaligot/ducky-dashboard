// The first letter or digit, without what comes before it, such as a sign or an emoji.
export const letterOf = (name: string) =>
  name
    .normalize("NFC")
    .match(/[\p{L}\p{Nd}]/u)?.[0]
    .toUpperCase() ?? "#";

// A hue in degrees that depends only on the ID, so every device has the same one.
export function hueOf(id: string) {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.codePointAt(0)!) % 1_000_003;
  // Two IDs that are almost the same get colors that are far apart.
  return (hash * 137) % 360;
}
