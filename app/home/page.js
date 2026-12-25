import { redirect } from "next/navigation";
import { slugToTab, tabToSlug } from "@/lib/workspace/tabs";

// Old workspace address, still linked from outside (/home?Contacts): forwards to the project picker, keeping the tab.
export default async function HomePage({ searchParams }) {
  const [first] = Object.keys((await searchParams) || {});
  const slug = tabToSlug(first);
  redirect(slugToTab(slug) ? `/project?tab=${slug}` : "/project");
}
