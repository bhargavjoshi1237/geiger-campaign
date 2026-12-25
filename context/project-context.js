"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useCallback,
} from "react";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { getUser } from "@/lib/supabase/user";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";

// Active-project context for the Campaign workspace. The whole dashboard is
// scoped to one project at a time: every data-layer call is filtered by the
// active project's id and RLS enforces org membership on top.
//
// The active project lives in the URL (/project/<uuid>/…, via useWorkspaceUrl)
// so a refresh or shared link stays on it; localStorage only remembers the last
// choice to pre-select it on a fresh visit. Projects themselves are the shared
// suite entity public.projects — read through a public-schema client, narrowed
// to the caller's orgs by that table's own RLS.

const ProjectContext = createContext(undefined);

const LAST_PROJECT_KEY = "geiger-campaign:last-project";

// The project to open when none is in the URL: the last-used one (if still
// valid), else the first. Returns null for an empty list.
export function pickDefaultProjectId(projects) {
  if (!projects || projects.length === 0) return null;
  try {
    const remembered = window.localStorage.getItem(LAST_PROJECT_KEY);
    if (remembered && projects.some((p) => p.id === remembered)) {
      return remembered;
    }
  } catch {
    // ignore storage failures
  }
  return projects[0].id;
}

// A public-schema view of the base client. public.projects / the org bootstrap
// RPC live in the shared public schema, not this app's own schema.
function publicClient() {
  return createClient().schema("public");
}

function slugify(name) {
  return (
    String(name || "")
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "project"
  );
}

export function ProjectProvider({ children }) {
  const { projectId, setProject } = useWorkspaceUrl();
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  // True when the list couldn't be read, so an outage never looks like "you have no projects".
  const [failed, setFailed] = useState(false);

  // Pure fetch of the caller's projects (RLS returns only orgs they belong to); null when it failed.
  const fetchProjects = useCallback(async () => {
    if (!isSupabaseConfigured()) return [];
    try {
      const sb = publicClient();
      const { data, error } = await sb
        .from("projects")
        .select("id, name, slug, organization_id, created_by")
        .is("deleted_at", null)
        .order("created_at", { ascending: true });
      if (error) {
        console.error("[project-context] load", error.message);
        return null;
      }
      return data || [];
    } catch (e) {
      console.error("[project-context] load", e);
      return null;
    }
  }, []);

  // A failed reload keeps the projects already on screen.
  const publish = useCallback((rows) => {
    if (rows) setProjects(rows);
    setFailed(!rows);
    setLoading(false);
  }, []);

  // Re-load and publish into state (exposed so callers can refresh after a
  // mutation elsewhere).
  const refresh = useCallback(async () => {
    const rows = await fetchProjects();
    publish(rows);
    return rows;
  }, [fetchProjects, publish]);

  // Load once on mount (setState happens in the async continuation, not
  // synchronously in the effect body).
  useEffect(() => {
    let alive = true;
    fetchProjects().then((rows) => {
      if (alive) publish(rows);
    });
    return () => {
      alive = false;
    };
  }, [fetchProjects, publish]);

  // Remember the last valid active project so /project (and a fresh visit) can
  // reopen it. The active project id itself comes from the path
  // (/project/<id>/…); route components handle redirecting a missing/stale id.
  useEffect(() => {
    if (loading || !projectId) return;
    if (!projects.some((p) => p.id === projectId)) return;
    try {
      window.localStorage.setItem(LAST_PROJECT_KEY, projectId);
    } catch {
      // ignore storage failures (private mode etc.)
    }
  }, [loading, projects, projectId]);

  const project = useMemo(
    () => projects.find((p) => p.id === projectId) || null,
    [projects, projectId],
  );

  // Create a project in the open project's organization (or the caller's own, made if needed), then select it.
  // Resolves { project } or { error: message to show }.
  const openOrganizationId = project?.organization_id ?? null;
  const createProject = useCallback(
    async (name) => {
      if (!isSupabaseConfigured()) return { error: "Campaign isn't connected to a database." };
      try {
        const sb = publicClient();
        const user = await getUser();
        let organizationId = openOrganizationId;
        if (!organizationId) {
          const { data: ownOrganizationId, error: orgError } = await sb.rpc("flow_ensure_user_organization");
          if (orgError) {
            console.error("[project-context] ensureOrg", orgError.message);
            return { error: "Couldn't find or create your organization. Try again." };
          }
          organizationId = ownOrganizationId;
        }
        const { data, error } = await sb
          .from("projects")
          .insert({
            name: name?.trim() || "Untitled project",
            slug: `${slugify(name)}-${Math.random().toString(36).slice(2, 7)}`,
            organization_id: organizationId ?? null,
            created_by: user?.id ?? null,
            status: "active",
          })
          .select("id, name, slug, organization_id, created_by")
          .single();
        if (error) {
          console.error("[project-context] create", error.message);
          // 42501: the organization role doesn't include creating projects.
          return {
            error:
              error.code === "42501"
                ? "Your role in this organization can't create projects. Ask an owner or admin to create it."
                : "Couldn't create the project. Try again.",
          };
        }
        setProjects((prev) => [...prev, data]);
        setProject(data.id);
        return { project: data };
      } catch (e) {
        console.error("[project-context] create", e);
        return { error: "Couldn't create the project. Try again." };
      }
    },
    [setProject, openOrganizationId],
  );

  const value = useMemo(
    () => ({
      project,
      projectId: project?.id || null,
      projects,
      loading,
      failed,
      setActiveProject: setProject,
      createProject,
      refresh,
    }),
    [project, projects, loading, failed, setProject, createProject, refresh],
  );

  return (
    <ProjectContext.Provider value={value}>{children}</ProjectContext.Provider>
  );
}

// The landing playground's one fixed project: no fetch, no URL, no remembered choice.
export function PlaygroundProjectProvider({ project, children }) {
  const value = useMemo(
    () => ({
      project,
      projectId: project.id,
      projects: [project],
      loading: false,
      failed: false,
      setActiveProject: () => {},
      createProject: async () => ({ error: "Projects can't be created in the demo." }),
      refresh: async () => [project],
    }),
    [project],
  );

  return (
    <ProjectContext.Provider value={value}>{children}</ProjectContext.Provider>
  );
}

export function useProject() {
  const ctx = useContext(ProjectContext);
  if (ctx === undefined) {
    throw new Error("useProject must be used within a ProjectProvider");
  }
  return ctx;
}

// For chrome that also renders outside the workspace (the landing header): null when no provider is mounted.
export function useOptionalProject() {
  return useContext(ProjectContext) ?? null;
}
