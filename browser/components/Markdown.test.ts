import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown } from "./Markdown.tsx";

const html = (text: string) =>
  renderToStaticMarkup(createElement(Markdown, { text }));

test("HTML in a message is shown as text", () => {
  assert.equal(
    html("<script>alert(1)</script>\n\nA <b onclick=x>word</b>"),
    "&lt;script&gt;alert(1)&lt;/script&gt;\n<p>A &lt;b onclick=x&gt;word&lt;/b&gt;</p>",
  );
});

test("No image is loaded", () => {
  assert.equal(
    html("![A chart](https://example.com/a.png) ![](//example.com/b.png)"),
    "<p>[Image: A chart] [Image]</p>",
  );
});

test("Only https links can be opened", () => {
  assert.match(
    html("[Guide](https://example.com/a)"),
    /<a href="https:\/\/example\.com\/a"[^>]*rel="noreferrer"[^>]*>Guide<\/a>/,
  );
  for (const address of [
    "http://example.com",
    "javascript:alert(1)",
    "//example.com",
    "/#devices",
    "#devices",
    "paseo://h/a",
    "mailto:a@example.com",
  ])
    assert.equal(html(`[Guide](${address})`), "<p>Guide</p>");
  assert.equal(html("www.example.com"), "<p>www.example.com</p>");
});

test("Two estimates are not crossed out", () => {
  assert.equal(html("~5 min, then ~10 min"), "<p>~5 min, then ~10 min</p>");
});
