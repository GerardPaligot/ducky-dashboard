// What the dashboard and the service say to each other. Only the socket of the dashboard takes
// the first two, and no browser can send them.
export const fromHeader = "X-Ducky-From";
export const deviceHeader = "X-Ducky-Device";
// The token that a device gets, for its cookie.
export const rememberHeader = "X-Ducky-Remember";

// A page on this computer, a page with the cookie of a device, or one that has none yet.
export const froms = ["mac", "device", "newcomer"] as const;
export type From = (typeof froms)[number];

// What the dashboard and its page say to each other: the token that each change needs.
export const tokenHeader = "X-Ducky-Token";
// The path of the script that the page runs, which is another one after an update.
export const pageHeader = "X-Ducky-Page";
