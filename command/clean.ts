// One line without what a terminal obeys: control characters, and those that turn the
// direction of the text.
export const clean = (value: string) =>
  value
    .replace(/[\t\n\r\u2028\u2029]+/g, " ")
    .replace(/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, "")
    .trim();
