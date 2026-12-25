// Demo pictures, drawn on a canvas in the visitor's browser: nothing is loaded from another site, and the
// Image Editor gets a real JPEG to work on. Without a canvas (the node tests) every picture is one pixel.

import { noise } from "./helpers.js";

const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

// sky top, sky bottom, sun, then the hills from back to front.
const PALETTES = {
  kestrel: ["#c9d8dc", "#f2e3cf", "#ffffff", "#8fa9b0", "#54747d", "#23434d"],
  atlas: ["#f0dcc2", "#e6b98a", "#fff4df", "#b9794a", "#7d4a2b", "#3f2416"],
  solace: ["#bfe0ea", "#fbe7d0", "#fff7e6", "#6fb3c4", "#2f7f95", "#174a5a"],
  summit: ["#d9d2e6", "#f4c9b2", "#fff1dc", "#9c86b0", "#63527f", "#2f2748"],
  northwind: ["#d6e2d8", "#f1ecd2", "#ffffff", "#8da88f", "#537058", "#273c2d"],
  orbit: ["#22252b", "#565c68", "#f3f3f0", "#3a3e47", "#24272d", "#121418"],
  studio: ["#f3e6dc", "#f0b9a0", "#fff6ea", "#d98663", "#2f6f73", "#1b4043"],
  fernway: ["#e9efcf", "#f7e1ab", "#fffbe7", "#b4bf67", "#7b8b38", "#414c1c"],
};

const cache = new Map();

function draw(canvas, palette, seed) {
  const { width: w, height: h } = canvas;
  const ctx = canvas.getContext("2d");
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, palette[0]);
  sky.addColorStop(1, palette[1]);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  ctx.globalAlpha = 0.85;
  ctx.fillStyle = palette[2];
  ctx.beginPath();
  ctx.arc(w * (0.25 + noise(seed) * 0.5), h * (0.28 + noise(seed + 1) * 0.14), Math.min(w, h) * 0.11, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  [3, 4, 5].forEach((tone, layer) => {
    const base = h * (0.52 + layer * 0.15);
    const swell = h * (0.12 - layer * 0.02);
    ctx.fillStyle = palette[tone];
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += Math.max(4, w / 120)) {
      const t = (x / w) * Math.PI * 2;
      const y = Math.sin(t * (0.8 + layer * 0.45) + seed * 1.7 + layer) * swell + Math.sin(t * 2.3 + seed + layer * 2) * swell * 0.4;
      ctx.lineTo(x, base + y);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
  });
}

export function demoImage(palette, seed = 1, width = 1200, height = 800) {
  if (typeof document === "undefined") return PIXEL;
  const key = `${palette}:${seed}:${width}x${height}`;
  if (!cache.has(key)) {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      draw(canvas, PALETTES[palette] || PALETTES.studio, seed);
      cache.set(key, canvas.toDataURL("image/jpeg", 0.82));
    } catch {
      cache.set(key, PIXEL);
    }
  }
  return cache.get(key);
}

// A small file kept in the browser's memory, so opening or downloading it never asks a server.
export function demoFile(text, type = "text/plain") {
  if (typeof document === "undefined") return "data:,";
  const key = `file:${type}:${text}`;
  if (!cache.has(key)) cache.set(key, URL.createObjectURL(new Blob([text], { type })));
  return cache.get(key);
}

// One page of plain text as a PDF.
export function demoPdf(title, lines = []) {
  const safe = (s) => String(s).replace(/[^\x20-\x7e]/g, "-").replace(/([()\\])/g, "\\$1");
  const text = [`BT /F1 22 Tf 64 760 Td (${safe(title)}) Tj ET`, ...lines.map((l, i) => `BT /F1 12 Tf 64 ${720 - i * 20} Td (${safe(l)}) Tj ET`)].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const start = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return demoFile(out, "application/pdf");
}

// The studio's mark for the brand kit: two overlapping circles on a transparent PNG.
export function demoLogo(color = "#E8613C", ink = "#1f2937", size = 256) {
  if (typeof document === "undefined") return PIXEL;
  const key = `logo:${color}:${ink}:${size}`;
  if (!cache.has(key)) {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(size * 0.4, size * 0.5, size * 0.32, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = size * 0.07;
      ctx.strokeStyle = ink;
      ctx.beginPath();
      ctx.arc(size * 0.62, size * 0.5, size * 0.3, 0, Math.PI * 2);
      ctx.stroke();
      cache.set(key, canvas.toDataURL("image/png"));
    } catch {
      cache.set(key, PIXEL);
    }
  }
  return cache.get(key);
}
