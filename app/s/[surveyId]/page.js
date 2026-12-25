import { notFound } from "next/navigation";
import { connection } from "next/server";
import { adminClient } from "@/lib/supabase/admin";
import { loadSurvey, publicSurveyView } from "@/lib/acquisition/server/loaders";
import { loadBrandKit } from "@/lib/content/brand_server";
import { HeightReporter } from "@/lib/acquisition/ui/height_reporter";
import { PublicShell } from "@/lib/acquisition/ui/public_shell";
import { SurveyForm } from "@/lib/acquisition/ui/survey_form";

// /s/:surveyId — the hosted survey. ?gc=<contact token> ties the answers to that contact; ?embed=1 is the
// same survey without the page around it, for an iframe on the customer's own site.

export async function generateMetadata({ params }) {
  const { surveyId } = await params;
  const db = adminClient();
  const survey = db ? await loadSurvey(db, surveyId) : null;
  return { title: survey?.name || "Survey", robots: { index: false, follow: false }, referrer: "strict-origin-when-cross-origin" };
}

function Heading({ title, children }) {
  return (
    <div className="space-y-2">
      <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl" style={{ fontFamily: "var(--brand-font-heading, inherit)" }}>
        {title}
      </h1>
      {children ? <p className="whitespace-pre-line text-base leading-7 text-muted-foreground">{children}</p> : null}
    </div>
  );
}

export default async function HostedSurveyPage({ params, searchParams }) {
  await connection();
  const { surveyId } = await params;
  const { gc, embed } = await searchParams;
  const embedded = embed === "1";
  const frame = (brand, content) => {
    const shell = (
      <PublicShell brand={brand} frame={embedded ? "embed" : "page"}>
        {content}
      </PublicShell>
    );
    return embedded ? <HeightReporter id={surveyId}>{shell}</HeightReporter> : shell;
  };

  const db = adminClient();
  if (!db) return frame({}, <Heading title="This survey is unavailable">Please try again later.</Heading>);
  const survey = await loadSurvey(db, surveyId);
  if (!survey) {
    if (!embedded) notFound();
    return frame({}, <Heading title="This survey is unavailable">It may have been removed.</Heading>);
  }
  const brand = await loadBrandKit(db, survey.projectId);
  if (survey.status !== "live") {
    return frame(
      brand,
      <Heading title={survey.name}>{survey.status === "closed" ? "This survey has closed. Thanks for your interest." : "This survey isn't open yet."}</Heading>,
    );
  }
  const view = publicSurveyView(survey);
  return frame(
    brand,
    <div className={embedded ? "space-y-6" : "space-y-8"}>
      <Heading title={view.name}>{view.intro}</Heading>
      <SurveyForm survey={view} contactToken={typeof gc === "string" ? gc : ""} embedded={embedded} />
    </div>,
  );
}
