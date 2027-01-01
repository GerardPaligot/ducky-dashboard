import assert from "node:assert/strict";
import { later } from "./page.mjs";

// In the page: the contrast of each element with what is behind it. Given one element, it
// gives one number, undefined once the page removed it.
const measure = (given, fill) => {
  const pen = document
    .createElement("canvas")
    .getContext("2d", { willReadFrequently: true });
  const paint = (...colors) => {
    pen.clearRect(0, 0, 1, 1);
    for (const color of colors) {
      pen.fillStyle = color;
      pen.fillRect(0, 0, 1, 1);
    }
    return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  const light = (rgb) => {
    const [r, g, b] = rgb.map((v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrastOf = (el) => {
    if (!el.isConnected) return;
    const behind = [];
    for (let at = fill ? el.parentElement : el; at; at = at.parentElement)
      behind.unshift(getComputedStyle(at).backgroundColor);
    const { backgroundColor, color, opacity } = getComputedStyle(el);
    const back = paint(...behind);
    const front = paint(fill ? backgroundColor : color).map(
      (v, i) => v * opacity + back[i] * (1 - opacity),
    );
    const [a, b] = [light(front), light(back)].sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
  };
  return Array.isArray(given)
    ? given.map((el) => ({
        value: contrastOf(el),
        text: (el.textContent || el.outerHTML).slice(0, 80),
      }))
    : contrastOf(given);
};

export const contrast = (target, { fill = false } = {}) =>
  target.evaluate(measure, fill);

const pictures = ".bot-picture";
const words = "h2, h3, legend, b, small, p, summary span, .place";

// Every picture and every text of an area that is on screen has enough contrast.
export async function readable(area, texts = words) {
  for (const [what, limit] of [
    [pictures, 3],
    [texts, 4.5],
  ])
    for (const { value, text } of await area
      .locator(what)
      .filter({ visible: true })
      .evaluateAll(measure, false))
      assert(value >= limit, `${value.toFixed(2)} for ${text}`);
}

export const useTheme = (page, value) =>
  page.evaluate((v) => {
    document.documentElement.dataset.theme = v;
  }, value);

// Checks and saves a dialog in both themes, on a computer and on a phone.
export const viewsOf = ({ page, dialog, shot, narrow, wide, fits }) =>
  async function views(name) {
    for (const value of ["dark", "light"]) {
      await useTheme(page, value);
      await readable(dialog);
      await shot(name + "-" + value);
      await narrow();
      assert(await fits(dialog), name);
      await shot(name + "-mobile-" + value);
      await wide();
    }
  };

// The same for a part of a page, in both themes, and on a phone.
export const areaViewsOf =
  ({ page, narrow, wide, fits, shot }) =>
  async (title, area, at = area) => {
    const show = () =>
      at.first().evaluate((el) => el.scrollIntoView({ block: "center" }));
    // A notice would cover the view. The one of a failure stays until the owner closes it.
    await later(page.locator(".toast:not(.click-notice)"), { state: "hidden" });
    await show();
    await shot(title + "-dark");
    await useTheme(page, "light");
    await shot(title + "-light");
    await useTheme(page, "dark");
    await narrow();
    await show();
    assert(await fits(area), title);
    await shot(title + "-phone");
    await wide();
  };
