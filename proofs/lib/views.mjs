import assert from "node:assert/strict";
import { later } from "./page.mjs";

// The contrast of an element with what is behind it, for its text or its lines. With
// `fill`, it is for the background of the element. Undefined once the page removed it.
export const contrast = (target, { fill = false } = {}) =>
  target.evaluate((el, fill) => {
    if (!el.isConnected) return;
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
  }, fill);

// The pictures and the texts of a dialog that anyone must be able to read.
async function readable(dialog) {
  const least = async (targets, limit) => {
    for (const target of await targets.all()) {
      if (!(await target.isVisible())) continue;
      const value = await contrast(target);
      if (value === undefined) continue;
      const text = await target.evaluate(
        (el) => el.textContent || el.outerHTML,
      );
      assert(value >= limit, `${value.toFixed(2)} for ${text.slice(0, 80)}`);
    }
  };
  await least(dialog.locator(".bot-picture"), 3);
  await least(
    dialog.locator("h2, h3, legend, b, small, p, summary span, .place"),
    4.5,
  );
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
