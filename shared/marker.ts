// The mark of a launch in what its agent writes on the code service. The code service
// does not show it. All the reviewers write with the account of the owner, so nothing
// else says which one it was. Public repositories show it in the source of a comment, so
// it holds only the ID.

// It comes before the 🤖, because a robot comment is known by its end.
export const markerOf = (requestId: string) => `<!-- ducky:${requestId} -->`;

const marker =
  /<!-- ducky:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}) -->/gi;

// The launches that a text names, once for each time.
export const launchesIn = (body: string) =>
  [...body.matchAll(marker)].map(([, id]) => id.toLowerCase());
