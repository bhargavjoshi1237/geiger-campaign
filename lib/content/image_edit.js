// The Image Editor's model (pure): what was done to an image, never the pixels. An edit is applied in this order:
// turn and mirror the source, crop it, scale it, adjust its colors, then lay the texts on top.
// `source` is { width, height } of the image as loaded; crop is in source pixels after turning and mirroring.

export const MAX_SIDE = 4096;
const MIN_CROP = 16;
const HISTORY = 50;

export const ADJUSTMENTS = [
  { key: "brightness", label: "Brightness" },
  { key: "contrast", label: "Contrast" },
  { key: "saturation", label: "Saturation" },
];

export const CROP_RATIOS = [
  { value: "free", label: "Free", ratio: null },
  { value: "original", label: "Original", ratio: "original" },
  { value: "1:1", label: "1:1", ratio: 1 },
  { value: "4:5", label: "4:5", ratio: 4 / 5 },
  { value: "3:2", label: "3:2", ratio: 3 / 2 },
  { value: "16:9", label: "16:9", ratio: 16 / 9 },
  { value: "9:16", label: "9:16", ratio: 9 / 16 },
  { value: "1.91:1", label: "1.91:1", ratio: 1.91 },
];

export const FORMATS = [
  { value: "image/jpeg", label: "JPEG", ext: "jpg", hint: "Best for photos. No transparent parts." },
  { value: "image/png", label: "PNG", ext: "png", hint: "Best for logos and screenshots. Bigger files." },
  { value: "image/webp", label: "WebP", ext: "webp", hint: "Small files for web pages. Some mail apps can't show it." },
];

const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

export function newEdit(source) {
  const crop = { x: 0, y: 0, w: source.width, h: source.height };
  return {
    rotate: 0,
    flipX: false,
    flipY: false,
    crop,
    scale: fullScale(crop),
    brightness: 100,
    contrast: 100,
    saturation: 100,
    texts: [],
  };
}

const maxScale = (crop) => MAX_SIDE / Math.max(crop.w, crop.h);

// Every pixel the source has, unless that is more than the largest side allows.
export const fullScale = (crop) => Math.min(1, maxScale(crop));

// The size of the turned image, which is what the crop moves around in.
export function boundsOf(edit, source) {
  return edit.rotate % 180 === 0 ? { w: source.width, h: source.height } : { w: source.height, h: source.width };
}

// The pixel size of the finished image.
export function outputSize(edit) {
  return { w: Math.max(1, Math.round(edit.crop.w * edit.scale)), h: Math.max(1, Math.round(edit.crop.h * edit.scale)) };
}

// Quarter turn: direction 1 is clockwise, -1 the other way. The crop turns with the image.
export function rotateEdit(edit, source, direction) {
  const { w: W, h: H } = boundsOf(edit, source);
  const { x, y, w, h } = edit.crop;
  return {
    ...edit,
    rotate: (edit.rotate + (direction > 0 ? 90 : 270)) % 360,
    // Mirroring happens after turning, so a quarter turn swaps its axes.
    flipX: edit.flipY,
    flipY: edit.flipX,
    crop: direction > 0 ? { x: H - (y + h), y: x, w: h, h: w } : { x: y, y: W - (x + w), w: h, h: w },
  };
}

export function flipEdit(edit, source, axis) {
  const { w: W, h: H } = boundsOf(edit, source);
  const { x, y, w, h } = edit.crop;
  return axis === "x"
    ? { ...edit, flipX: !edit.flipX, crop: { ...edit.crop, x: W - (x + w) } }
    : { ...edit, flipY: !edit.flipY, crop: { ...edit.crop, y: H - (y + h) } };
}

// An image nobody resized keeps every pixel it has; a resized one keeps the scale it was given.
export function setCrop(edit, crop) {
  const untouched = edit.scale === fullScale(edit.crop);
  return { ...edit, crop, scale: untouched ? fullScale(crop) : Math.min(edit.scale, maxScale(crop)) };
}

export function moveCrop(crop, dx, dy, bounds) {
  return { ...crop, x: clamp(crop.x + dx, 0, bounds.w - crop.w), y: clamp(crop.y + dy, 0, bounds.h - crop.h) };
}

// Drags one edge or corner ("n", "se", …) to a point. With a ratio, only corners make sense and the other corner stays put.
export function resizeCrop(crop, handle, point, bounds, ratio = null) {
  const min = Math.min(MIN_CROP, bounds.w, bounds.h);
  let left = crop.x;
  let top = crop.y;
  let right = crop.x + crop.w;
  let bottom = crop.y + crop.h;
  if (handle.includes("w")) left = clamp(point.x, 0, right - min);
  if (handle.includes("e")) right = clamp(point.x, left + min, bounds.w);
  if (handle.includes("n")) top = clamp(point.y, 0, bottom - min);
  if (handle.includes("s")) bottom = clamp(point.y, top + min, bounds.h);
  let w = right - left;
  let h = bottom - top;
  if (!ratio || handle.length !== 2) return { x: left, y: top, w, h };

  const maxW = handle.includes("w") ? right : bounds.w - left;
  const maxH = handle.includes("n") ? bottom : bounds.h - top;
  w = Math.min(Math.max(w, h * ratio), maxW, maxH * ratio);
  h = w / ratio;
  return { x: handle.includes("w") ? right - w : left, y: handle.includes("n") ? bottom - h : top, w, h };
}

// The largest area with this ratio that fits the image, centred where the crop is now. No ratio keeps the crop as it is.
export function cropToRatio(crop, ratio, bounds) {
  const value = ratio === "original" ? bounds.w / bounds.h : ratio;
  if (!value) return crop;
  const w = Math.min(bounds.w, bounds.h * value);
  const h = w / value;
  return {
    x: clamp(crop.x + crop.w / 2 - w / 2, 0, bounds.w - w),
    y: clamp(crop.y + crop.h / 2 - h / 2, 0, bounds.h - h),
    w,
    h,
  };
}

// Sets the finished width or height in pixels; the other side follows so nothing gets stretched.
export function resizeTo(edit, side, pixels) {
  const wanted = Number(pixels);
  if (!Number.isFinite(wanted) || wanted < 1) return edit;
  return { ...edit, scale: Math.min(Math.round(wanted) / edit.crop[side], maxScale(edit.crop)) };
}

// Colors ---------------------------------------------------------------------

export const isAdjusted = (edit) => ADJUSTMENTS.some(({ key }) => edit[key] !== 100);

// Changes RGBA bytes in place, the way the CSS brightness(), contrast() and saturate() filters do.
// Done by hand because not every browser supports filters on a canvas.
export function adjustPixels(data, { brightness = 100, contrast = 100, saturation = 100 }) {
  const b = brightness / 100;
  const c = contrast / 100;
  const s = saturation / 100;
  const tone = new Float32Array(256);
  for (let v = 0; v < 256; v += 1) tone[v] = clamp((clamp((v / 255) * b, 0, 1) - 0.5) * c + 0.5, 0, 1) * 255;
  for (let i = 0; i < data.length; i += 4) {
    const red = tone[data[i]];
    const green = tone[data[i + 1]];
    const blue = tone[data[i + 2]];
    const grey = 0.213 * red + 0.715 * green + 0.072 * blue;
    // The byte array rounds and clamps on write.
    data[i] = grey + (red - grey) * s;
    data[i + 1] = grey + (green - grey) * s;
    data[i + 2] = grey + (blue - grey) * s;
  }
  return data;
}

// Texts ----------------------------------------------------------------------

// x and y are the middle of the text as a share of the image; size is a share of its height, in percent.
export function newText(id, defaults = {}) {
  return { id, text: "Your text", x: 0.5, y: 0.5, size: 10, color: "#FFFFFF", font: "", bold: true, align: "center", shadow: true, ...defaults };
}

export const updateText = (edit, id, patch) => ({ ...edit, texts: edit.texts.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
export const removeText = (edit, id) => ({ ...edit, texts: edit.texts.filter((t) => t.id !== id) });

export function moveText(edit, id, dx, dy) {
  return { ...edit, texts: edit.texts.map((t) => (t.id === id ? { ...t, x: clamp(t.x + dx, 0, 1), y: clamp(t.y + dy, 0, 1) } : t)) };
}

export const LINE_HEIGHT = 1.2;
export const textPixels = (text, height) => Math.max(1, (text.size / 100) * height);

// Where each line goes, for an image of `size` pixels. measure(line) -> its width at textPixels(text, size.h).
export function layoutText(text, size, measure) {
  const px = textPixels(text, size.h);
  const lines = String(text.text || "").split("\n");
  const widths = lines.map(measure);
  const w = Math.max(...widths);
  const h = lines.length * px * LINE_HEIGHT;
  const box = { x: text.x * size.w - w / 2, y: text.y * size.h - h / 2, w, h };
  return {
    box,
    lines: lines.map((line, i) => ({
      line,
      x: text.align === "left" ? box.x : text.align === "right" ? box.x + w - widths[i] : box.x + (w - widths[i]) / 2,
      y: box.y + (i + 0.5) * px * LINE_HEIGHT,
    })),
  };
}

// Undo and redo ----------------------------------------------------------------

export const historyOf = (present) => ({ past: [], present, future: [], base: null });

// A step still in progress (dragging, sliding, typing): shown at once, one undo step when it is committed.
export const live = (h, present) => ({ ...h, present, base: h.base ?? h.present });

export function commit(h) {
  if (h.base === null) return h;
  if (h.base === h.present) return { ...h, base: null };
  return { past: [...h.past, h.base].slice(-HISTORY), present: h.present, future: [], base: null };
}

export const apply = (h, present) => commit(live(commit(h), present));

export function undo(h) {
  const c = commit(h);
  if (!c.past.length) return c;
  return { past: c.past.slice(0, -1), present: c.past.at(-1), future: [c.present, ...c.future], base: null };
}

export function redo(h) {
  const c = commit(h);
  if (!c.future.length) return c;
  return { past: [...c.past, c.present], present: c.future[0], future: c.future.slice(1), base: null };
}

// "hero.png" + JPEG -> "hero-edited.jpg"; an already edited name isn't marked twice.
export function editedName(name, mime) {
  const stem = String(name || "image").replace(/\.[^.]+$/, "").replace(/-edited$/, "") || "image";
  return `${stem}-edited.${FORMATS.find((f) => f.value === mime)?.ext || "png"}`;
}
