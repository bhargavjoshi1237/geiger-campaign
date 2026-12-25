"use client";

import { fontStack, googleFontsHref, normalizeHex } from "@/lib/content/brand";
import { adjustPixels, boundsOf, isAdjusted, layoutText, outputSize, textPixels } from "@/lib/content/image_edit";

// Draws an edit from lib/content/image_edit.js on a canvas, for the preview and for the exported file.

const SYSTEM_FONT = "system-ui, -apple-system, 'Segoe UI', sans-serif";
const WHITE = "#FFFFFF";

// Loads a picture through a blob of our own: a canvas that drew an image straight from another address can't be exported.
export async function loadPicture(source) {
  let blob = source;
  if (typeof source === "string") {
    // The browser may hold a copy fetched for an <img>, without the headers a script needs; the second try skips it.
    const res = await fetch(source).catch(() => fetch(source, { cache: "reload" }));
    if (!res.ok) throw new Error(`The image answered ${res.status}`);
    blob = await res.blob();
  }
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("The image has no size");
    return { image, width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

const fonts = new Map();

// Makes a brand font usable on a canvas. Resolves either way: without the font, the fallback is drawn.
export function loadFont(name) {
  if (!name) return Promise.resolve();
  if (!fonts.has(name)) {
    const href = googleFontsHref({ fontHeading: name });
    const ready = !href
      ? Promise.resolve()
      : new Promise((resolve) => {
          const link = document.createElement("link");
          link.rel = "stylesheet";
          link.href = href;
          link.onload = resolve;
          link.onerror = resolve;
          document.head.appendChild(link);
        })
          .then(() => Promise.all([400, 700].map((weight) => document.fonts.load(`${weight} 32px "${name}"`))))
          .catch(() => {});
    fonts.set(name, ready);
  }
  return fonts.get(name);
}

const fontOf = (text, px) => `${text.bold ? 700 : 400} ${px}px ${fontStack(text.font) || SYSTEM_FONT}`;

let ruler = null;

// The box each text takes up on an image of `size`, for selecting and dragging it.
export function textBoxes(texts, size) {
  ruler ??= document.createElement("canvas").getContext("2d");
  return texts.map((text) => {
    ruler.font = fontOf(text, textPixels(text, size.h));
    return { id: text.id, ...layoutText(text, size, (line) => ruler.measureText(line).width).box };
  });
}

function drawTexts(ctx, texts, size) {
  for (const text of texts) {
    const px = textPixels(text, size.h);
    ctx.save();
    ctx.font = fontOf(text, px);
    ctx.textBaseline = "middle";
    ctx.fillStyle = normalizeHex(text.color) || WHITE;
    if (text.shadow) {
      ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
      ctx.shadowBlur = px * 0.18;
      ctx.shadowOffsetY = px * 0.04;
    }
    for (const { line, x, y } of layoutText(text, size, (l) => ctx.measureText(l).width).lines) ctx.fillText(line, x, y);
    ctx.restore();
  }
}

// Draws `picture` onto `canvas` at `size` pixels. `whole` shows all of the turned image, for cropping; without it the
// crop is applied and the texts are drawn. `paper` fills behind transparent parts.
export function drawEdit(canvas, picture, edit, size, { whole = false, paper = "" } = {}) {
  const bounds = boundsOf(edit, picture);
  const region = whole ? { x: 0, y: 0, w: bounds.w, h: bounds.h } : edit.crop;
  canvas.width = size.w;
  canvas.height = size.h;
  const ctx = canvas.getContext("2d");
  ctx.save();
  ctx.imageSmoothingQuality = "high";
  ctx.scale(size.w / region.w, size.h / region.h);
  ctx.translate(bounds.w / 2 - region.x, bounds.h / 2 - region.y);
  ctx.scale(edit.flipX ? -1 : 1, edit.flipY ? -1 : 1);
  ctx.rotate((edit.rotate * Math.PI) / 180);
  ctx.drawImage(picture.image, -picture.width / 2, -picture.height / 2, picture.width, picture.height);
  ctx.restore();
  if (isAdjusted(edit)) {
    const pixels = ctx.getImageData(0, 0, size.w, size.h);
    adjustPixels(pixels.data, edit);
    ctx.putImageData(pixels, 0, 0);
  }
  if (paper) {
    ctx.save();
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, size.w, size.h);
    ctx.restore();
  }
  if (!whole) drawTexts(ctx, edit.texts, size);
}

// The finished file, or null when this browser can't write the format.
export async function exportEdit(picture, edit, { mime, quality = 90 }) {
  await Promise.all([...new Set(edit.texts.map((t) => t.font))].map(loadFont));
  const canvas = document.createElement("canvas");
  drawEdit(canvas, picture, edit, outputSize(edit), { paper: mime === "image/jpeg" ? WHITE : "" });
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, quality / 100));
  // Browsers that don't know a format quietly answer with a PNG.
  return blob?.type === mime ? blob : null;
}
