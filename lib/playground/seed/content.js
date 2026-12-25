// Content seed: the asset library (pictures drawn in the visitor's browser, small documents kept in memory)
// and Halcyon's brand kit, whose postal address every marketing email needs.

import { STUDIO, personId } from "./people.js";
import { between, daysAgo, record, seedIds } from "./helpers.js";
import { demoFile, demoImage, demoLogo, demoPdf } from "./images.js";

const aid = seedIds({ asset: 640, brand_kit: 641 });

export const assetId = (n) => aid("asset", n);

export const POSTAL_ADDRESS = "Rua da Boavista 42, 1200-068 Lisbon, Portugal";

// [name, palette, picture n, width, height, folder, tags, alt text, days ago, person n]
const PICTURES = [
  ["aero-coast-road.jpg", "kestrel", 2, 1600, 1000, "Kestrel Aero", ["kestrel", "hero"], "The Kestrel Aero on a coast road at dawn", 41, 7],
  ["aero-workshop.jpg", "kestrel", 9, 1200, 1200, "Kestrel Aero", ["kestrel"], "Frames hanging in the workshop", 38, 7],
  ["aero-test-ride.jpg", "kestrel", 14, 1600, 900, "Kestrel Aero", ["kestrel", "event"], "Riders lining up for a test ride", 11, 6],
  ["atlas-bags.jpg", "atlas", 1, 1600, 1000, "Atlas Coffee", ["atlas", "packaging"], "Atlas Coffee packaging on a shelf", 52, 5],
  ["atlas-cafe-alfama.jpg", "atlas", 6, 1600, 900, "Atlas Coffee", ["atlas", "space"], "The café counter in the morning", 29, 5],
  ["atlas-beans.jpg", "atlas", 11, 1080, 1080, "Atlas Coffee", ["atlas"], "Beans cooling after the roast", 27, 5],
  ["solace-terrace.jpg", "solace", 4, 1600, 1000, "Solace Hotels", ["solace", "hero"], "A terrace over the sea at Solace", 36, 6],
  ["solace-room.jpg", "solace", 8, 1200, 1500, "Solace Hotels", ["solace"], "A quiet room with the window open", 35, 6],
  ["summit-stage.jpg", "summit", 3, 1600, 900, "Creative Summit", ["summit", "hero"], "Evening light over the summit venue", 33, 11],
  ["summit-crowd.jpg", "summit", 12, 1600, 1000, "Creative Summit", ["summit"], "People finding their seats", 32, 11],
  ["northwind-ridge.jpg", "northwind", 5, 1600, 1000, "Northwind", ["northwind"], "Hikers on a ridge under low cloud", 18, 7],
  ["northwind-rain.jpg", "northwind", 13, 1080, 1350, "Northwind", ["northwind"], "A jacket drying by the door", 17, 7],
  ["orbit-headphones.jpg", "orbit", 7, 1200, 1200, "Orbit Audio", ["orbit", "product"], "Headphones on a dark table", 24, 3],
  ["studio-team.jpg", "studio", 10, 1600, 900, "", ["studio"], "The studio on a Friday afternoon", 60, 2],
];

const DOCUMENTS = () => [
  ["Kestrel Aero press sheet.pdf", "document", "application/pdf", demoPdf("Kestrel Aero", ["Drawn in one weekend, tested for a year.", "Sizes 52 to 58. Three colours. From 4,200 euros."]), 184_000, "Kestrel Aero", ["press"], 30, 11],
  ["Solace winter rates.pdf", "document", "application/pdf", demoPdf("Solace winter weekends", ["Two nights, late check-out.", "From 189 euros a night, breakfast included."]), 96_000, "Solace Hotels", ["rates"], 12, 6],
  ["Summit speakers.csv", "document", "text/csv", demoFile("name,topic,day\nJames Whitaker,Small budgets,1\nChloe Martin,Type that ages well,2\n", "text/csv"), 2_400, "Creative Summit", ["summit"], 22, 11],
  ["Tone of voice.txt", "document", "text/plain", demoFile("Short sentences. Say what happened. No exclamation marks in subject lines."), 1_100, "", ["brand"], 57, 10],
];

export function contentSeed() {
  const pictures = PICTURES.map(([name, palette, seed, width, height, folder, tags, alt, days, who], i) =>
    record(aid("asset", i + 1), daysAgo(days), {
      name,
      kind: "image",
      url: demoImage(palette, seed, width, height),
      storage_path: null,
      size: between(seed * 21, 140, 820) * 1024,
      width,
      height,
      mime: "image/jpeg",
      alt_text: alt,
      tags,
      folder,
      created_by: personId(who),
    }),
  );
  const documents = DOCUMENTS().map(([name, kind, mime, url, size, folder, tags, days, who], i) =>
    record(aid("asset", PICTURES.length + 1 + i), daysAgo(days), {
      name,
      kind,
      url,
      storage_path: null,
      size,
      width: null,
      height: null,
      mime,
      alt_text: "",
      tags,
      folder,
      created_by: personId(who),
    }),
  );
  return {
    assets: [...pictures, ...documents],
    brand_kits: [
      record(aid("brand_kit", 1), daysAgo(120), {
        name: "Halcyon Studio",
        logo_url: demoLogo(STUDIO.brandColor, "#1F2937"),
        logo_dark_url: demoLogo(STUDIO.brandColor, "#F9FAFB"),
        icon_url: demoLogo(STUDIO.brandColor, STUDIO.accentColor, 128),
        primary_color: STUDIO.brandColor,
        accent_color: STUDIO.accentColor,
        text_color: "#1F2937",
        background_color: "#FFFFFF",
        font_heading: "",
        font_body: "",
        voice: "Short sentences and plain words. We say what happened and what it's for. We never shout, and we don't use exclamation marks in subject lines.",
        footer_text: "You're getting this because you asked for news from Halcyon Studio.",
        company_address: POSTAL_ADDRESS,
        social_links: { website: "https://halcyon.example.com", instagram: "https://social.example.com/halcyon", linkedin: "https://social.example.com/company/halcyon" },
        metadata: { palette: [{ name: "Clay", hex: "#D98663" }, { name: "Deep sea", hex: "#1B4043" }, { name: "Paper", hex: "#F7F1EA" }] },
        created_by: personId(1),
        updated_at: daysAgo(19),
      }),
    ],
  };
}
