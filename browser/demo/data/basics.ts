export const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60000).toISOString();

export const days = (count: number) => ago(count * 1440);

// A commit whose ID starts like this.
export const commitId = (start: string) => start.padEnd(40, "0");

export const repository = "example/android";

export const pullUrl = (number: number) =>
  "https://github.com/" + repository + "/pull/" + number;

export const notes = "example/notes";
