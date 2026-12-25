import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MAX_SIDE,
  adjustPixels,
  apply,
  boundsOf,
  commit,
  cropToRatio,
  editedName,
  flipEdit,
  historyOf,
  layoutText,
  live,
  moveCrop,
  newEdit,
  newText,
  outputSize,
  redo,
  resizeCrop,
  resizeTo,
  rotateEdit,
  setCrop,
  undo,
} from "@/lib/content/image_edit";

const SOURCE = { width: 400, height: 200 };
const inside = (crop, bounds) =>
  crop.x >= -1e-9 && crop.y >= -1e-9 && crop.x + crop.w <= bounds.w + 1e-9 && crop.y + crop.h <= bounds.h + 1e-9;

// Follows one source pixel through an edit the way the canvas transform does: turn, mirror, then move into place.
function track(edit, point) {
  const { w, h } = boundsOf(edit, SOURCE);
  let x = point.x - SOURCE.width / 2;
  let y = point.y - SOURCE.height / 2;
  for (let turned = 0; turned < edit.rotate; turned += 90) [x, y] = [-y, x];
  if (edit.flipX) x = -x;
  if (edit.flipY) y = -y;
  return { x: x + w / 2, y: y + h / 2 };
}

test("turning and mirroring keeps the same part of the picture in the crop", () => {
  const corner = { x: 100, y: 50 };
  let edit = setCrop(newEdit(SOURCE), { x: 100, y: 50, w: 60, h: 40 });
  const steps = [
    (e) => rotateEdit(e, SOURCE, 1),
    (e) => flipEdit(e, SOURCE, "x"),
    (e) => rotateEdit(e, SOURCE, 1),
    (e) => rotateEdit(e, SOURCE, -1),
    (e) => flipEdit(e, SOURCE, "y"),
    (e) => rotateEdit(e, SOURCE, -1),
    (e) => rotateEdit(e, SOURCE, -1),
  ];
  for (const step of steps) {
    edit = step(edit);
    const at = track(edit, corner);
    const { x, y, w, h } = edit.crop;
    assert.ok(inside(edit.crop, boundsOf(edit, SOURCE)));
    // The tracked corner must still be one of the crop's corners.
    assert.ok([x, x + w].some((v) => Math.abs(v - at.x) < 1e-9) && [y, y + h].some((v) => Math.abs(v - at.y) < 1e-9));
  }
});

test("four quarter turns, or two mirrors, change nothing", () => {
  const start = setCrop(newEdit(SOURCE), { x: 10, y: 20, w: 30, h: 40 });
  assert.deepEqual([1, 1, 1, 1].reduce((e, d) => rotateEdit(e, SOURCE, d), start), start);
  assert.deepEqual(rotateEdit(rotateEdit(start, SOURCE, 1), SOURCE, -1), start);
  assert.deepEqual(flipEdit(flipEdit(start, SOURCE, "x"), SOURCE, "x"), start);
});

test("a crop never leaves the image, and keeps its ratio when asked", () => {
  const bounds = { w: 400, h: 200 };
  const crop = { x: 100, y: 50, w: 100, h: 100 };
  assert.deepEqual(moveCrop(crop, 1000, -1000, bounds), { x: 300, y: 0, w: 100, h: 100 });
  for (const handle of ["n", "e", "s", "w", "ne", "se", "sw", "nw"]) {
    for (const point of [{ x: -50, y: -50 }, { x: 900, y: 900 }, { x: 150, y: 100 }]) {
      const free = resizeCrop(crop, handle, point, bounds);
      assert.ok(inside(free, bounds) && free.w >= 16 && free.h >= 16);
      if (handle.length === 2) {
        const square = resizeCrop(crop, handle, point, bounds, 1);
        assert.ok(inside(square, bounds));
        assert.ok(Math.abs(square.w - square.h) < 1e-9);
      }
    }
  }
  assert.deepEqual(cropToRatio(crop, 1, bounds), { x: 50, y: 0, w: 200, h: 200 });
  assert.deepEqual(cropToRatio(crop, "original", bounds), { x: 0, y: 0, w: 400, h: 200 });
  assert.equal(cropToRatio(crop, null, bounds), crop);
});

test("resizing keeps proportions and stays under the largest size", () => {
  const edit = newEdit(SOURCE);
  assert.deepEqual(outputSize(resizeTo(edit, "w", 100)), { w: 100, h: 50 });
  assert.deepEqual(outputSize(resizeTo(edit, "h", 100)), { w: 200, h: 100 });
  assert.equal(outputSize(resizeTo(edit, "w", 99_999)).w, MAX_SIDE);
  assert.equal(resizeTo(edit, "w", ""), edit);
  const huge = newEdit({ width: 9000, height: 3000 });
  assert.equal(outputSize(huge).w, MAX_SIDE);
  // Cropping a huge image gives back the detail that didn't fit before, but not after someone chose a size.
  const part = { x: 0, y: 0, w: 1000, h: 500 };
  assert.deepEqual(outputSize(setCrop(huge, part)), { w: 1000, h: 500 });
  assert.deepEqual(outputSize(setCrop(resizeTo(huge, "w", 900), part)), { w: 100, h: 50 });
});

test("color adjustments match the CSS filters and leave transparency alone", () => {
  const pixel = () => new Uint8ClampedArray([200, 100, 50, 128]);
  assert.deepEqual([...adjustPixels(pixel(), {})], [200, 100, 50, 128]);
  assert.deepEqual([...adjustPixels(pixel(), { brightness: 0 })], [0, 0, 0, 128]);
  assert.deepEqual([...adjustPixels(pixel(), { brightness: 200 })].slice(0, 3), [255, 200, 100]);
  const [r, g, b, a] = adjustPixels(pixel(), { saturation: 0 });
  assert.ok(r === g && g === b && a === 128);
  assert.deepEqual([...adjustPixels(pixel(), { contrast: 0 })].slice(0, 3), [128, 128, 128]);
});

test("a drag or a slide is one undo step", () => {
  let h = historyOf(0);
  h = live(live(live(h, 1), 2), 3);
  assert.equal(h.past.length, 0);
  h = commit(h);
  h = apply(h, 4);
  assert.deepEqual([h.past, h.present], [[0, 3], 4]);
  h = undo(h);
  assert.equal(h.present, 3);
  h = undo(undo(h));
  assert.equal(h.present, 0);
  h = redo(redo(redo(h)));
  assert.equal(h.present, 4);
  // A new step after undoing drops what could have been redone; an unfinished one still counts.
  assert.deepEqual(apply(undo(h), 9).future, []);
  assert.equal(undo(live(h, 5)).present, 4);
  assert.equal(commit(live(h, h.present)).past.length, h.past.length);
});

test("text is laid out around its middle", () => {
  const text = newText("a", { text: "wide\nx", size: 10, align: "right" });
  const { box, lines } = layoutText(text, { w: 1000, h: 500 }, (line) => line.length * 10);
  assert.deepEqual(box, { x: 480, y: 190, w: 40, h: 120 });
  assert.deepEqual(lines.map((l) => l.x), [480, 510]);
  assert.deepEqual(lines.map((l) => l.y), [220, 280]);
});

test("edited files get a name that says so once", () => {
  assert.equal(editedName("hero.png", "image/jpeg"), "hero-edited.jpg");
  assert.equal(editedName("hero-edited.jpg", "image/webp"), "hero-edited.webp");
  assert.equal(editedName("", "image/png"), "image-edited.png");
});
