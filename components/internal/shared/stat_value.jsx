import React from "react";

// Use around a formatted number given to StatsBar, StatGrid or RollingNumber. Those read a comma as a thousands mark, so
// "41,2 %" would roll up to "412 %"; a value with a decimal comma is passed as an element, which they show as it is.
// They also drop plain spaces ("25 min ago" -> "25minago"), so spaces are made non-breaking.
export function statValue(text) {
  return /\d,\d{1,2}(?!\d)/.test(String(text)) ? <span>{text}</span> : typeof text === "string" ? text.replace(/ /g, "\u00a0") : text;
}
