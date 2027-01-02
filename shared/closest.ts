// What the owner probably meant, when they wrote a name that is not there.

// How many letters to add, remove, replace or swap with the next one.
function distance(a: string, b: string) {
  const rows = [Array.from({ length: b.length + 1 }, (_, i) => i)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const swapped =
        i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
      row[j] = Math.min(
        rows[i - 1][j] + 1,
        row[j - 1] + 1,
        rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
        swapped ? rows[i - 2][j - 2] + 1 : Infinity,
      );
    }
    rows.push(row);
  }
  return rows[a.length][b.length];
}

// The closest name, or nothing when more than a third of its letters are wrong.
export function closest(wanted: string, names: string[]): string | undefined {
  const near = names
    .map((name) => ({
      name,
      wrong: distance(wanted.toLowerCase(), name.toLowerCase()),
    }))
    .filter(({ name, wrong }) => wrong <= name.length / 3)
    .sort((a, b) => a.wrong - b.wrong);
  return near[0]?.name;
}

export function unknownName(what: string, wanted: string, names: string[]) {
  if (!names.length) return `There is no ${what} here.`;
  const near = closest(wanted, names);
  return (
    `There is no ${what} with the name ${wanted} here.` +
    (near === undefined ? "" : ` Did you mean ${near}?`) +
    ` Choose one of these: ${names.join(", ")}.`
  );
}
