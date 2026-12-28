import assert from "node:assert/strict";

// Checks a list of steps as the owner sees it. No picture, text, mark or line covers
// another one, nothing leaves the list, and no word continues on the next line. With
// `cut`, a word that is wider than the screen can.
export async function readable(list, title, { cut = false } = {}) {
  const problems = await list.evaluate((list, cut) => {
    const found = [];
    const parts = [];
    const add = (name, rect, of) => {
      if (rect.width && rect.height)
        parts.push({ name, of, ...rect.toJSON(), x: undefined, y: undefined });
    };
    for (const el of list.querySelectorAll(".round, .mark"))
      // The mark is on the edge of its own picture.
      add(el.className, el.getBoundingClientRect(), el.closest(".member"));
    const texts = document.createTreeWalker(list, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const text = texts.currentNode;
      const holder = text.parentElement;
      if (holder.closest(".sr-only, .round, .mark")) continue;
      // The prompts of a plan are closed.
      if (!holder.checkVisibility()) continue;
      const range = document.createRange();
      for (const { 0: word, index } of text.data.matchAll(/[^\s-]+-?/g)) {
        range.setStart(text, index);
        range.setEnd(text, index + word.length);
        const rects = [...range.getClientRects()];
        if (!cut && new Set(rects.map((r) => r.top)).size > 1)
          found.push(`The word ${word} is cut.`);
        for (const rect of rects) add(word, rect, text);
      }
    }
    // The line between two steps is not an element, so its place comes from its style.
    for (const el of [list, ...list.querySelectorAll("li")])
      for (const side of ["::before", "::after"]) {
        const style = getComputedStyle(el, side);
        if (style.position !== "absolute" || style.content === "none") continue;
        const box = el.getBoundingClientRect();
        const [left, top, width, height] = [
          parseFloat(style.left) + box.left,
          parseFloat(style.top) + box.top,
          Math.max(parseFloat(style.width), 1),
          Math.max(parseFloat(style.height), 1),
        ];
        if (style.display !== "none")
          add("line", new DOMRect(left, top, width, height), side);
      }
    const outer = list.getBoundingClientRect();
    // Two lines of the same text can touch.
    const apart = (a, b) =>
      a.right <= b.left + 1 ||
      b.right <= a.left + 1 ||
      a.bottom <= b.top + 1 ||
      b.bottom <= a.top + 1;
    for (const [i, a] of parts.entries()) {
      if (a.left < outer.left - 1 || a.right > outer.right + 1)
        found.push(`${a.name} leaves the list.`);
      for (const b of parts.slice(i + 1))
        if (a.of !== b.of && !apart(a, b))
          found.push(`${a.name} and ${b.name} overlap.`);
    }
    return parts.length ? [...new Set(found)] : ["The list is empty."];
  }, cut);
  assert.deepEqual(problems, [], title);
}
