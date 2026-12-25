"use client";

import React from "react";
import { BrandEditor } from "./brand_editor";

const SECTIONS = ["logo", "colors", "fonts", "voice", "social", "footer", "sender"];

// The whole brand. Settings -> Branding edits the same records through the same editor.
export function BrandKitScreen() {
  return (
    <BrandEditor
      title="Brand Kit"
      description="Your logo, colors, fonts and wording, used by emails and hosted pages."
      sections={SECTIONS}
    />
  );
}

export default BrandKitScreen;
