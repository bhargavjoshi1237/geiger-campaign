"use client";

import React from "react";
import { BrandEditor } from "../content/brand_editor";

const SECTIONS = ["footer", "sender", "logo", "colors"];

// What every email shows about its sender: the parts of the Brand Kit that sending needs, in the same records.
export function BrandingScreen() {
  return (
    <BrandEditor
      title="Branding"
      description="What every email shows about you. Fonts, voice and social links are in Content, Brand Kit."
      sections={SECTIONS}
    />
  );
}

export default BrandingScreen;
