export const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60000).toISOString();

export const days = (count: number) => ago(count * 1440);

// A due date is a day on the reader's calendar. Swedish writes it as YYYY-MM-DD.
export function dueIn(count: number) {
  const day = new Date();
  day.setDate(day.getDate() + count);
  return day.toLocaleDateString("sv");
}

// A commit whose ID starts like this.
export const commitId = (start: string) => start.padEnd(40, "0");

// The GitHub account of the owner.
export const owner = "sample-owner";

export const repository = "example/android";

export const pullUrl = (number: number) =>
  "https://github.com/" + repository + "/pull/" + number;

export const notes = "example/notes";
