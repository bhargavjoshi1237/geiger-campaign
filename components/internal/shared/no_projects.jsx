"use client";

import React, { useEffect, useState } from "react";
import { FolderPlus, Loader2, LogIn, RefreshCw, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button, Card, Field, Input, LoadingArea } from "@geiger/ui";
import { useProject } from "@/context/project-context";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { getUser } from "@/lib/supabase/user";

// Sign-in and organizations belong to geiger-dash at the domain root, so these are plain links, not next/link.
const LOGIN_HREF = `/login?next=${encodeURIComponent(`${process.env.NEXT_PUBLIC_BASE_PATH || ""}/project`)}`;

function Panel({ icon: Icon, title, children }) {
  return (
    <div className="flex min-h-full w-full items-center justify-center px-4 py-16">
      <Card className="w-full max-w-md gap-0 rounded-2xl border-border bg-surface-subtle p-6 sm:p-8">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-surface-card text-muted-foreground">
          <Icon className="h-5 w-5" />
        </div>
        <h1 className="mt-5 text-xl font-semibold tracking-tight text-foreground">{title}</h1>
        {children}
      </Card>
    </div>
  );
}

// Name field + submit state for the first project.
function useCreateProject() {
  const { createProject } = useProject();
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (saving) return;
    if (!name.trim()) {
      toast.error("Give your project a name.");
      return;
    }
    setSaving(true);
    const { project, error } = await createProject(name);
    setSaving(false);
    if (!project) {
      toast.error(error || "Couldn't create the project.");
      return;
    }
    toast.success(`Created "${project.name}".`);
    setName("");
  };

  return { name, setName, saving, submit };
}

function CreateFirstProject() {
  const { name, setName, saving, submit } = useCreateProject();
  return (
    <Panel icon={FolderPlus} title="Create your first project">
      <p className="mt-1.5 text-sm text-muted-foreground">
        A project holds the contacts, campaigns and settings for one brand or client. You can add more later.
      </p>
      <form
        className="mt-6 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label="Project name" htmlFor="first-project-name">
          <Input
            id="first-project-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Acme newsletter"
            maxLength={80}
            autoFocus
          />
        </Field>
        <Button type="submit" className="w-full" disabled={saving || !name.trim()}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Create project
        </Button>
      </form>
      <p className="mt-5 text-xs text-text-secondary">
        Expected to see a project here? Someone may still need to add you to their organization.{" "}
        <a href="/org" className="font-medium text-foreground underline underline-offset-4">
          See your organizations
        </a>
      </p>
    </Panel>
  );
}

// What /project shows when there is no project to open: sign in, try again, or create the first one.
export function NoProjects() {
  const { failed, refresh } = useProject();
  const [signedIn, setSignedIn] = useState(null);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    let alive = true;
    getUser()
      .catch(() => null)
      .then((user) => {
        if (alive) setSignedIn(Boolean(user));
      });
    return () => {
      alive = false;
    };
  }, []);

  if (signedIn === null) return <LoadingArea label="Loading projects" />;

  if (!isSupabaseConfigured()) {
    return (
      <Panel icon={TriangleAlert} title="Campaign isn't set up">
        <p className="mt-1.5 text-sm text-muted-foreground">This server has no database connection, so there are no projects to open.</p>
      </Panel>
    );
  }

  if (!signedIn) {
    return (
      <Panel icon={LogIn} title="Sign in to open Campaign">
        <p className="mt-1.5 text-sm text-muted-foreground">Your projects show up here once you&apos;re signed in to Geiger.</p>
        <Button asChild className="mt-6 w-full">
          <a href={LOGIN_HREF}>Sign in</a>
        </Button>
      </Panel>
    );
  }

  if (failed) {
    return (
      <Panel icon={TriangleAlert} title="Couldn't load your projects">
        <p className="mt-1.5 text-sm text-muted-foreground">Nothing is lost. Check your connection and try again.</p>
        <Button
          className="mt-6 w-full"
          disabled={retrying}
          onClick={async () => {
            setRetrying(true);
            await refresh();
            setRetrying(false);
          }}
        >
          {retrying ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Try again
        </Button>
      </Panel>
    );
  }

  return <CreateFirstProject />;
}

export default NoProjects;
