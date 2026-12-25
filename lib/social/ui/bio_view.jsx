import React from "react";
import { ArrowUpRight } from "lucide-react";
import { PublicShell } from "@/lib/acquisition/ui/public_shell";
import { bioBrand, normalizeBioTheme, visibleBioLinks } from "@/lib/social/bio_model";

// A link-in-bio page. The public page and the editor's phone preview both render this, so they always
// match. Without `hrefFor` (the preview) links don't go anywhere. Server-safe (no hooks).

const LINK = "group flex min-h-12 items-center justify-between gap-3 rounded-xl px-4 py-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const STYLES = {
  outline: `${LINK} border border-border-strong bg-transparent text-foreground transition-colors hover:bg-surface-hover`,
  solid: `${LINK} bg-primary text-primary-foreground transition-opacity hover:opacity-90 focus-visible:ring-offset-2 focus-visible:ring-offset-background`,
};

export function BioView({ page, links, brand, hrefFor, frame = "page" }) {
  const theme = normalizeBioTheme(page.theme);
  const shown = visibleBioLinks(links);
  const avatar = page.avatarUrl || brand?.iconUrl || "";
  const title = page.title || brand?.displayName || "";
  const className = STYLES[theme.buttonStyle];

  return (
    <PublicShell brand={bioBrand(theme, brand)} frame={frame}>
      <div className="flex flex-col items-center text-center">
        {avatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={avatar} alt="" className="h-20 w-20 rounded-full border border-border bg-surface-card object-cover" />
        ) : null}
        {title ? (
          <h1 className="mt-4 text-xl font-semibold tracking-tight text-foreground" style={{ fontFamily: "var(--brand-font-heading, inherit)" }}>
            {title}
          </h1>
        ) : null}
        {page.bio ? <p className="mt-2 max-w-md whitespace-pre-line text-sm leading-6 text-muted-foreground">{page.bio}</p> : null}
      </div>

      <nav aria-label="Links" className="mt-8 flex flex-col gap-3">
        {shown.length ? (
          shown.map((link) => {
            const content = (
              <>
                <span className="min-w-0 flex-1 truncate text-left">{link.label || link.url}</span>
                <ArrowUpRight aria-hidden="true" className="h-4 w-4 shrink-0 opacity-70 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </>
            );
            return hrefFor ? (
              <a key={link.id} href={hrefFor(link)} rel="noopener" className={className}>
                {content}
              </a>
            ) : (
              <div key={link.id} className={className}>
                {content}
              </div>
            );
          })
        ) : (
          <p className="text-center text-sm text-text-secondary">No links yet.</p>
        )}
      </nav>
    </PublicShell>
  );
}

export default BioView;
