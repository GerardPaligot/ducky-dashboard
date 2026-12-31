// Names for the middle of a sentence. A long list ends with how many more there are.
const listed = (names: string[]) =>
  names.length > 1
    ? names.slice(0, -1).join(", ") + " and " + names.at(-1)
    : names[0];

const namesShown = 5;

export const shortList = (files: string[]) => {
  const more = files.length - namesShown;
  return listed([
    ...files.slice(0, namesShown),
    ...(more > 0 ? [`${more} more`] : []),
  ]);
};
