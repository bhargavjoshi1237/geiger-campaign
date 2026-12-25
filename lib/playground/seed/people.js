// The suite's cast (../cast.js, kept identical across repos) with every address moved under example.com,
// so nothing in this demo can point at a domain someone might own. Seeds and routes import people from here.

import * as cast from "../cast.js";

export const DEMO_DOMAIN = "halcyon.example.com";

export function demoAddress(text) {
  return String(text ?? "")
    .replace(/\bhalcyon\.studio\b/g, DEMO_DOMAIN)
    .replace(/\.example(?!\.com)\b/g, ".example.com");
}

// studioMail("hello") -> hello@halcyon.example.com
export const studioMail = (name) => `${name}@${DEMO_DOMAIN}`;

export const STUDIO = { ...cast.STUDIO, domain: DEMO_DOMAIN };
export const PEOPLE = cast.PEOPLE.map((p) => ({ ...p, email: demoAddress(p.email) }));
export const CLIENTS = cast.CLIENTS.map((c) => ({ ...c, email: demoAddress(c.email) }));

// The signed-in visitor.
export const PLAYGROUND_PERSON = PEOPLE[0];

export const personId = cast.personId;
export const person = (n) => PEOPLE.find((p) => p.n === n) ?? PEOPLE[0];
