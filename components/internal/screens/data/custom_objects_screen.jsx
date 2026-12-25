"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Plus, Boxes, Pencil, Copy, Database, Trash2, FileText, Braces, Rows3, FileUp, Code2, Loader2 } from "lucide-react";
import { MainScreenWrapper } from "@/components/internal/shared/screen_wrappers";
import { ListPagination, usePagination } from "@/components/internal/shared/pagination";
import { EditorShell } from "@/components/internal/shared/editor_shell";
import FilterDropdown from "@/components/internal/screens/overview/filter_dropdown";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { forgetUnsaved } from "@/lib/workspace/leave_guard";
import { useProject } from "@/context/project-context";
import { useRbac } from "@/context/rbac-context";
import { getUser } from "@/lib/supabase/user";
import { LIST_LIMIT } from "@/components/internal/screens/commerce/constants";
import {
  contactHasRecord,
  contactIdsByEmail,
  createObjectRecord,
  createObjectType,
  getObjectType,
  importObjectRecords,
  listObjectRecords,
  listObjectTypes,
  softDeleteObjectRecord,
  softDeleteObjectType,
  updateObjectRecord,
  updateObjectType,
} from "@/lib/supabase/custom_objects";
import { recordLabel, sanitizeFields, toKey, KEY_PATTERN } from "@/lib/data/fields";
import { objectTag } from "@/lib/data/merge_fields";
import { SchemaEditor } from "./shared/schema_editor";
import { RecordDialog } from "./shared/record_dialog";
import { CsvImport } from "./shared/csv_import";
import { CodeBlock } from "./shared/code_block";
import { TagList } from "./shared/tag_list";
import { useDataFormat } from "./shared/use_data_format";
import { useStoredSearch } from "./shared/use_stored_search";
import { appBaseUrl, DANGER_BUTTON, DANGER_ICON_BUTTON, OUTLINE_BUTTON } from "./shared/format";
import {
  ActionMenu,
  Badge,
  Button,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  InlineTitleInput,
  Input,
  LoadingArea,
  ScreenHeader,
  SearchInput,
  SectionCard,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatsBar,
  Textarea,
  Toolbar,
} from "@geiger/ui";

const RECORDS_FILTER_OPTIONS = [
  { value: "all", label: "All objects" },
  { value: "populated", label: "Has records" },
  { value: "empty", label: "No records" },
];

const RELATIONSHIPS = [
  { value: "many", label: "Many per contact", hint: "e.g. bookings, tickets, orders" },
  { value: "one", label: "One per contact", hint: "e.g. a subscription or a membership" },
];

const OBJECT_NAV = [
  { key: "details", label: "Details", icon: FileText, desc: "How the object is named and how it relates to contacts." },
  { key: "schema", label: "Fields", icon: Braces, desc: "The fields every record stores. Keys are used in message tags and the API." },
  { key: "records", label: "Records", icon: Rows3, desc: "Stored records, optionally linked to a contact." },
  { key: "import", label: "Import", icon: FileUp, desc: "Add or update records from a CSV file." },
  { key: "api", label: "Messages & API", icon: Code2, desc: "Put a contact's own record in messages, and add records from your own systems." },
];

const MANAGE = "campaign.data.manage";

function CreateObjectDialog({ open, onOpenChange, onCreate, takenKeys }) {
  const [name, setName] = useState("");
  const [primaryLabel, setPrimaryLabel] = useState("");
  const [relationship, setRelationship] = useState("many");
  const apiName = toKey(name, "object");

  const reset = () => {
    setName("");
    setPrimaryLabel("");
    setRelationship("many");
  };

  const submit = () => {
    if (!name.trim()) {
      toast.error("Give the object a name.");
      return;
    }
    if (takenKeys.has(apiName)) {
      toast.error(`An object called ${apiName} already exists.`);
      return;
    }
    const label = primaryLabel.trim() || "Name";
    const primary = { key: toKey(label, "name"), label, type: "text", required: true };
    onCreate({ name: name.trim(), key: apiName, relationship, primaryField: primary.key, fields: [primary] });
    reset();
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) reset(); onOpenChange(o); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New custom object</DialogTitle>
          <DialogDescription>Model data beyond contacts. You can add more fields after creating it.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label="Object name" htmlFor="o-name" hint="Singular, e.g. Subscription.">
            <Input id="o-name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } }} placeholder="e.g. Subscription" autoFocus />
          </Field>
          <Field label="API name" hint="Made from the name. Used in message tags and the API.">
            <div className="rounded-md border border-border bg-background px-3 py-2 font-mono text-sm text-muted-foreground">{name.trim() ? apiName : "—"}</div>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Primary field label" htmlFor="o-primary" hint="Labels each record.">
              <Input id="o-primary" value={primaryLabel} onChange={(e) => setPrimaryLabel(e.target.value)} placeholder="e.g. Plan name" />
            </Field>
            <Field label="Records per contact">
              <Select value={relationship} onValueChange={setRelationship}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{RELATIONSHIPS.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} disabled={!name.trim()}>Create object</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const toDraft = (o) => ({
  name: o.name,
  pluralName: o.pluralName,
  description: o.description,
  relationship: o.relationship,
  primaryField: o.primaryField,
  fields: o.fields,
});

function RecordsSection({ object, projectId, canEdit, records, loading, stamp, onEdit, onDelete }) {
  const { count, fieldValue, relativeTime } = useDataFormat();
  const [query, setQuery] = useState("");
  const shownFields = object.fields.slice(0, 3);
  const capped = records.length >= LIST_LIMIT;
  const stored = useStoredSearch(capped ? query.trim() : "", (search) => listObjectRecords(projectId, object.id, { search, searchField: object.primaryField, limit: 500 }), stamp);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return records;
    if (capped) return stored.rows;
    return records.filter((r) => `${r.externalId} ${r.contact?.email ?? ""} ${Object.values(r.data).join(" ")}`.toLowerCase().includes(q));
  }, [records, query, capped, stored.rows]);
  const pager = usePagination(filtered, { resetKey: query });

  if (loading) return <LoadingArea size={44} panel label="Loading records" />;

  const columns = [
    {
      key: "label",
      header: "Record",
      render: (r) => (
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-medium text-foreground">{recordLabel(object.fields, r.data, { primaryField: object.primaryField, externalId: r.externalId })}</span>
          {r.externalId ? <span className="truncate font-mono text-xs text-text-tertiary">{r.externalId}</span> : null}
        </div>
      ),
    },
    ...shownFields
      .filter((f) => f.key !== object.primaryField)
      .slice(0, 2)
      .map((f) => ({ key: f.key, header: f.label, className: "max-w-[180px] truncate text-muted-foreground", render: (r) => fieldValue(f, r.data[f.key]) })),
    { key: "contact", header: "Contact", className: "max-w-[200px] truncate text-muted-foreground", render: (r) => r.contact?.email || r.contact?.name || "—" },
    { key: "updated", header: "Updated", className: "whitespace-nowrap text-muted-foreground", render: (r) => relativeTime(r.updatedAt) },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (r) =>
        canEdit ? (
          <ActionMenu
            label="Record actions"
            items={[
              { label: "Edit", icon: Pencil, onSelect: () => onEdit(r) },
              { separator: true },
              { label: "Delete", icon: Trash2, destructive: true, onSelect: () => onDelete(r) },
            ]}
          />
        ) : null,
    },
  ];

  return (
    <div className="space-y-4">
      <Toolbar>
        <SearchInput value={query} onChange={setQuery} placeholder={capped ? "Search by ID or name…" : "Search records…"} />
      </Toolbar>
      <DataTable
        columns={columns}
        data={pager.pageItems}
        getRowKey={(r) => r.id}
        onRowClick={canEdit ? onEdit : undefined}
        empty={stored.loading ? <LoadingArea size={40} label="Searching" className="py-8" /> : (
          <EmptyState
            icon={Rows3}
            title={query ? "No matches" : "No records yet"}
            description={query ? "Try a different search." : "Add a record by hand, import a CSV, or write records through the API."}
            className="rounded-xl border border-border bg-surface-subtle"
          />
        )}
      />
      <ListPagination {...pager} itemLabel="records" />
      {capped ? <p className="text-xs text-text-secondary">Showing the newest {count(LIST_LIMIT)} of {count(object.recordCount)} records. Search finds the older ones.</p> : null}
    </div>
  );
}

function ObjectEditor({ record: object, projectId, userId, canEdit, onBack, onSave, onDelete, onCountChange, onCount }) {
  const { count: formatNumber, formatDate } = useDataFormat();
  const [draft, setDraft] = useState(() => toDraft(object));
  const [saving, setSaving] = useState(false);
  const [records, setRecords] = useState([]);
  const [stamp, setStamp] = useState(0);
  const [recordsLoading, setRecordsLoading] = useState(true);
  const [dialog, setDialog] = useState(null);
  const { section } = useWorkspaceUrl();
  const set = (key) => (value) => setDraft((d) => ({ ...d, [key]: value }));
  const dirty = JSON.stringify({ ...draft, fields: sanitizeFields(draft.fields) }) !== JSON.stringify({ ...toDraft(object), fields: sanitizeFields(object.fields) }) || draft.fields.some((f) => f.isNew);

  // The list and the stored count, read again after a change whose result isn't known here.
  const refresh = useCallback(async () => {
    const [rows, fresh] = await Promise.all([listObjectRecords(projectId, object.id, { limit: LIST_LIMIT }), getObjectType(object.id)]);
    if (rows) setRecords(rows);
    if (fresh) onCount(object.id, fresh.recordCount);
    setStamp((s) => s + 1);
  }, [projectId, object.id, onCount]);

  useEffect(() => {
    let alive = true;
    listObjectRecords(projectId, object.id, { limit: LIST_LIMIT }).then((rows) => {
      if (!alive) return;
      setRecords(rows ?? []);
      setRecordsLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [projectId, object.id]);

  const save = async () => {
    if (!draft.name.trim()) {
      toast.error("An object needs a name.");
      return;
    }
    const fields = sanitizeFields(draft.fields);
    if (draft.fields.some((f) => !String(f.label || "").trim())) {
      toast.error("Every field needs a label.");
      return;
    }
    const primaryField = fields.some((f) => f.key === draft.primaryField) ? draft.primaryField : fields[0]?.key || "";
    setSaving(true);
    const saved = await onSave(object.id, { ...draft, name: draft.name.trim(), fields, primaryField });
    setSaving(false);
    if (saved) setDraft(toDraft(saved));
  };

  const saveRecord = async (existing, { externalId, contactId, contact, data }) => {
    if (object.relationship === "one" && contactId && contactId !== existing?.contactId && (await contactHasRecord(object.id, contactId, { exceptId: existing?.id }))) {
      toast.error("That contact already has a record of this object (one per contact).");
      return false;
    }
    if (existing) {
      const previous = records;
      setRecords((p) => p.map((r) => (r.id === existing.id ? { ...r, externalId, contactId, contact, data } : r)));
      const saved = await updateObjectRecord(existing.id, { externalId, contactId, data });
      if (!saved) {
        setRecords(previous);
        toast.error("Couldn't save the record. Is that external ID already used?");
        return false;
      }
      setRecords((p) => p.map((r) => (r.id === saved.id ? saved : r)));
      setStamp((s) => s + 1);
      toast.success("Record saved.");
      return true;
    }
    const id = crypto.randomUUID();
    const optimistic = { id, typeId: object.id, externalId, contactId, contact, data, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    setRecords((p) => [optimistic, ...p]);
    onCountChange(object.id, 1);
    const created = await createObjectRecord(projectId, { id, typeId: object.id, externalId, contactId, data, createdBy: userId });
    if (!created) {
      setRecords((p) => p.filter((r) => r.id !== id));
      onCountChange(object.id, -1);
      toast.error("Couldn't add the record. Is that external ID already used?");
      return false;
    }
    setRecords((p) => p.map((r) => (r.id === id ? created : r)));
    setStamp((s) => s + 1);
    toast.success("Record added.");
    return true;
  };

  const deleteRecord = async (r) => {
    setRecords((p) => p.filter((x) => x.id !== r.id));
    onCountChange(object.id, -1);
    if (await softDeleteObjectRecord(r.id)) {
      setStamp((s) => s + 1);
      toast.success("Record deleted.");
    } else {
      toast.error("Couldn't delete the record.");
      await refresh();
    }
  };

  const importRows = async (rows, { columns, hasEmail, onProgress }) => {
    const emails = rows.map((r) => r.contactEmail).filter(Boolean);
    const contactIds = emails.length ? await contactIdsByEmail(projectId, emails) : {};
    if (contactIds === null) return null;
    let unmatched = 0;
    const prepared = rows.map((r) => {
      const contactId = r.contactEmail ? contactIds[r.contactEmail.trim().toLowerCase()] || null : null;
      if (r.contactEmail && !contactId) unmatched += 1;
      // Without an email column the link a record already has stays.
      return { externalId: r.externalId, contactId: hasEmail ? contactId : undefined, data: r.data };
    });
    const out = await importObjectRecords(projectId, object.id, prepared, { createdBy: userId, columns, onProgress });
    await refresh();
    return out && { ...out, unmatched };
  };

  const base = appBaseUrl();
  const apiExample = `curl -X PUT ${base}/api/v1/objects/${object.key}/records \\
  -H "Authorization: Bearer gck_live_…" \\
  -H "Content-Type: application/json" \\
  -d '{
    "records": [
      {
        "external_id": "${object.key}_1001",
        "email": "jane@example.com",
        "data": { ${object.fields.slice(0, 2).map((f) => `"${f.key}": ${f.type === "number" ? "42" : f.type === "boolean" ? "true" : `"…"`}`).join(", ")} }
      }
    ]
  }'`;

  return (
    <>
      <EditorShell
        dirty={dirty}
        back={{ label: "Back", onClick: onBack }}
        title={
          <InlineTitleInput
            value={draft.name}
            onChange={(e) => set("name")(e.target.value)}
            disabled={!canEdit}
            aria-label="Object name"
            placeholder="Untitled object"
            className="text-2xl font-semibold tracking-tight text-foreground md:text-3xl"
          />
        }
        badges={
          <>
            <Badge variant="neutral" className="font-mono">{object.key}</Badge>
            <span className="text-xs text-text-tertiary">{formatNumber(object.recordCount)} records · Updated {formatDate(object.updatedAt)}</span>
          </>
        }
        actions={
          canEdit ? (
            <>
              <Button variant="ghost" size="icon" aria-label="Delete object" className={DANGER_ICON_BUTTON} onClick={() => onDelete(object)}>
                <Trash2 className="h-4 w-4" />
              </Button>
              <Button variant="outline" className={OUTLINE_BUTTON} disabled={!dirty || saving} onClick={save}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Save
              </Button>
            </>
          ) : null
        }
        nav={OBJECT_NAV}
        defaultSection="details"
        sectionAction={
          section === "records" && canEdit ? (
            <Button size="sm" className="bg-primary text-primary-foreground hover:bg-primary/90" onClick={() => setDialog({ record: null })} disabled={!object.fields.length}>
              <Plus className="h-3.5 w-3.5" /> Add record
            </Button>
          ) : null
        }
      >
        {({ active }) => (
          <>
            {active === "details" ? (
              <SectionCard bare title="Naming & relationship" description="What the object is called and how many records each contact can have.">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Object name" htmlFor="oe-name" hint="Singular, e.g. Subscription.">
                    <Input id="oe-name" value={draft.name} disabled={!canEdit} onChange={(e) => set("name")(e.target.value)} />
                  </Field>
                  <Field label="Plural label" htmlFor="oe-plural" hint="Used in lists.">
                    <Input id="oe-plural" value={draft.pluralName} disabled={!canEdit} onChange={(e) => set("pluralName")(e.target.value)} />
                  </Field>
                  <Field label="Records per contact" hint={RELATIONSHIPS.find((r) => r.value === draft.relationship)?.hint}>
                    <Select value={draft.relationship} onValueChange={set("relationship")} disabled={!canEdit}>
                      <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>{RELATIONSHIPS.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}</SelectContent>
                    </Select>
                  </Field>
                  <Field label="API name" hint="Can't be changed: message tags and the API use it.">
                    <div className="rounded-md border border-border bg-background px-3 py-2 font-mono text-sm text-muted-foreground">{object.key}</div>
                  </Field>
                  <Field label="Description" htmlFor="oe-desc" className="sm:col-span-2">
                    <Textarea id="oe-desc" value={draft.description} disabled={!canEdit} onChange={(e) => set("description")(e.target.value)} placeholder="What one record represents and where it comes from." rows={3} />
                  </Field>
                </div>
              </SectionCard>
            ) : null}

            {active === "schema" ? (
              <SectionCard bare title="Record schema" description="The label, key and type of each field, and which ones are required.">
                <SchemaEditor fields={draft.fields} onChange={set("fields")} primaryField={draft.primaryField} onPrimaryChange={set("primaryField")} readOnly={!canEdit} />
              </SectionCard>
            ) : null}

            {active === "records" ? (
              <RecordsSection
                object={object}
                projectId={projectId}
                canEdit={canEdit}
                records={records}
                loading={recordsLoading}
                stamp={stamp}
                onEdit={(r) => setDialog({ record: r })}
                onDelete={deleteRecord}
              />
            ) : null}

            {active === "import" ? (
              <SectionCard>
                {object.fields.length ? (
                  <CsvImport fields={object.fields} idLabel="External ID" withContact onImport={importRows} disabled={!canEdit} />
                ) : (
                  <p className="text-sm text-text-secondary">Add at least one field before importing.</p>
                )}
              </SectionCard>
            ) : null}

            {active === "api" ? (
              <div className="space-y-4">
                <SectionCard title="Use in messages" description="Paste a tag into an email, a text message or a subject line. Each contact sees their own record.">
                  <TagList rows={object.fields.map((f) => ({ key: objectTag(object, f.key), label: f.label }))} />
                  <p className="mt-3 text-xs text-text-secondary">
                    {object.relationship === "many" ? (
                      <>
                        <span className="font-mono">.0</span> is the contact&apos;s newest record; <span className="font-mono">.1</span>, <span className="font-mono">.2</span> and so on are older ones.{" "}
                      </>
                    ) : null}
                    A contact without a record sees nothing there, so add a fallback after a bar: <span className="font-mono">{`{{${objectTag(object, object.fields[0]?.key || "name")} | your plan}}`}</span>
                  </p>
                </SectionCard>
                <SectionCard title="Send records from your own system" description="Up to 500 records per request, with a secret key that has the data:write scope. A record whose external_id is already here is updated; email or contact_id links it to a contact.">
                  <CodeBlock code={apiExample} />
                </SectionCard>
              </div>
            ) : null}
          </>
        )}
      </EditorShell>
      {dialog ? (
        <RecordDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          title={dialog.record ? "Edit record" : `New ${object.name.toLowerCase()}`}
          fields={object.fields}
          record={dialog.record}
          withContact
          projectId={projectId}
          onSave={(values) => saveRecord(dialog.record, values)}
        />
      ) : null}
    </>
  );
}

export function CustomObjectsScreen() {
  const { projectId } = useProject();
  const { can } = useRbac();
  const canEdit = can(MANAGE);
  const { count: formatNumber, countStat, formatDate } = useDataFormat();
  const [objects, setObjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState(null);
  const [query, setQuery] = useState("");
  const [recordsFilter, setRecordsFilter] = useState("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const { recordId, openRecord, closeRecord } = useWorkspaceUrl();

  const reload = useCallback(async () => {
    const rows = await listObjectTypes(projectId);
    setObjects(rows ?? []);
  }, [projectId]);

  useEffect(() => {
    let alive = true;
    listObjectTypes(projectId).then((rows) => {
      if (!alive) return;
      setObjects(rows ?? []);
      setLoading(false);
    });
    getUser().then((u) => alive && setUserId(u?.id || null));
    return () => {
      alive = false;
    };
  }, [projectId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return objects.filter((o) => {
      if (recordsFilter === "populated" && o.recordCount === 0) return false;
      if (recordsFilter === "empty" && o.recordCount > 0) return false;
      if (q && !`${o.name} ${o.pluralName} ${o.key}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [objects, query, recordsFilter]);

  const stats = useMemo(
    () => [
      { label: "Objects", value: countStat(objects.length) },
      { label: "Records", value: countStat(objects.reduce((s, o) => s + o.recordCount, 0)) },
      { label: "Fields", value: countStat(objects.reduce((s, o) => s + o.fields.length, 0)) },
    ],
    [objects, countStat],
  );

  const pager = usePagination(filtered, { resetKey: `${query}|${recordsFilter}` });
  const takenKeys = useMemo(() => new Set(objects.map((o) => o.key)), [objects]);

  const persistCreate = async (input, { open = true } = {}) => {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const optimistic = { id, projectId, pluralName: `${input.name}s`, description: "", recordCount: 0, createdAt: now, updatedAt: now, ...input };
    setObjects((p) => [optimistic, ...p]);
    if (open) openRecord(id);
    const created = await createObjectType(projectId, { ...input, id, createdBy: userId });
    if (!created) {
      setObjects((p) => p.filter((o) => o.id !== id));
      if (open) {
        forgetUnsaved();
        closeRecord();
      }
      toast.error("Couldn't create the object.");
      return null;
    }
    setObjects((p) => p.map((o) => (o.id === id ? created : o)));
    return created;
  };

  const handleCreate = async (input) => {
    if (await persistCreate(input)) toast.success(`Created ${input.name}.`);
  };

  const handleSave = async (id, patch) => {
    const previous = objects;
    setObjects((p) => p.map((o) => (o.id === id ? { ...o, ...patch } : o)));
    const saved = await updateObjectType(id, patch);
    if (!saved) {
      setObjects(previous);
      toast.error("Couldn't save the object.");
      return null;
    }
    setObjects((p) => p.map((o) => (o.id === id ? saved : o)));
    toast.success("Object saved.");
    return saved;
  };

  // Copies the schema only; the API name gets a free suffix.
  const handleDuplicate = async (o) => {
    let key = `${o.key}_copy`.slice(0, 63);
    for (let n = 2; takenKeys.has(key); n += 1) key = `${o.key}_copy_${n}`.slice(0, 63);
    if (!KEY_PATTERN.test(key)) return;
    const created = await persistCreate(
      { name: `${o.name} (copy)`, pluralName: `${o.pluralName} (copy)`, key, description: o.description, relationship: o.relationship, primaryField: o.primaryField, fields: o.fields },
      { open: false },
    );
    if (created) toast.success("Object duplicated.");
  };

  const handleDelete = async (o) => {
    setDeleteTarget(null);
    setObjects((p) => p.filter((x) => x.id !== o.id));
    if (o.id === recordId) {
      forgetUnsaved();
      closeRecord();
    }
    if (await softDeleteObjectType(o.id)) {
      toast.success(`Deleted ${o.name}.`);
    } else {
      toast.error("Couldn't delete the object.");
      reload();
    }
  };

  const bumpCount = (id, delta) => setObjects((p) => p.map((o) => (o.id === id ? { ...o, recordCount: Math.max(0, o.recordCount + delta) } : o)));
  const setCount = useCallback((id, recordCount) => setObjects((p) => p.map((o) => (o.id === id ? { ...o, recordCount } : o))), []);

  const deleteDialog = (
    <Dialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete custom object</DialogTitle>
          <DialogDescription>
            Delete <span className="font-medium text-foreground">{deleteTarget?.name}</span> and hide its {formatNumber(deleteTarget?.recordCount)} records? Tags that start with{" "}
            <span className="font-mono">objects.{deleteTarget?.key}</span> then show their fallback text, or nothing, and the API stops taking records for it.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setDeleteTarget(null)}>Cancel</Button>
          <Button className={DANGER_BUTTON} onClick={() => handleDelete(deleteTarget)}>
            <Trash2 className="h-4 w-4" /> Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  const open = !loading ? objects.find((o) => o.id === recordId) : null;
  if (open) {
    return (
      <>
        <ObjectEditor key={open.id} record={open} projectId={projectId} userId={userId} canEdit={canEdit} onBack={closeRecord} onSave={handleSave} onDelete={setDeleteTarget} onCountChange={bumpCount} onCount={setCount} />
        {deleteDialog}
      </>
    );
  }

  const filtersActive = query || recordsFilter !== "all";
  const clearFilters = () => {
    setQuery("");
    setRecordsFilter("all");
  };

  const columns = [
    {
      key: "object",
      header: "Object",
      render: (o) => (
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-active text-muted-foreground">
            <Boxes className="h-4 w-4" />
          </span>
          <div className="flex min-w-0 flex-col">
            <span className="font-medium text-foreground">{o.name}</span>
            <span className="truncate text-xs text-text-secondary">{o.relationship === "one" ? "One per contact" : "Many per contact"}</span>
          </div>
        </div>
      ),
    },
    { key: "records", header: "Records", className: "tabular-nums text-muted-foreground", render: (o) => formatNumber(o.recordCount) },
    { key: "fields", header: "Fields", className: "tabular-nums text-muted-foreground", render: (o) => formatNumber(o.fields.length) },
    { key: "key", header: "API name", className: "font-mono text-muted-foreground" },
    { key: "updated", header: "Updated", className: "whitespace-nowrap text-muted-foreground", render: (o) => formatDate(o.updatedAt) },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (o) => (
        <ActionMenu
          label={`Actions for ${o.name}`}
          items={[
            { label: canEdit ? "Edit schema" : "View schema", icon: Pencil, onSelect: () => openRecord(o.id) },
            { label: "View records", icon: Database, onSelect: () => openRecord(o.id) },
            canEdit && { label: "Duplicate", icon: Copy, onSelect: () => handleDuplicate(o) },
            canEdit && { separator: true },
            canEdit && { label: "Delete", icon: Trash2, destructive: true, onSelect: () => setDeleteTarget(o) },
          ]}
        />
      ),
    },
  ];

  return (
    <MainScreenWrapper>
      <ScreenHeader
        title="Custom Objects"
        description="Model data beyond contacts — subscriptions, bookings, anything — and use it in messages."
        actions={
          canEdit ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" /> New object
            </Button>
          ) : null
        }
      />

      <StatsBar stats={stats} columns={3} />

      <Toolbar>
        <div className="flex items-center gap-2">
          <FilterDropdown value={recordsFilter} onValueChange={setRecordsFilter} options={RECORDS_FILTER_OPTIONS} height="h-9" />
        </div>
        <SearchInput value={query} onChange={setQuery} placeholder="Search objects…" />
      </Toolbar>

      {loading ? (
        <LoadingArea size={48} panel label="Loading custom objects" />
      ) : (
        <div className="space-y-5">
          <DataTable
            columns={columns}
            data={pager.pageItems}
            getRowKey={(o) => o.id}
            onRowClick={(o) => openRecord(o.id)}
            empty={
              <div className="rounded-xl border border-border bg-surface-subtle">
                <EmptyState
                  icon={Boxes}
                  title={filtersActive ? "No matches" : "No custom objects yet"}
                  description={filtersActive ? "Try a different search or filter." : "Create an object to store data like subscriptions or bookings against contacts."}
                  action={
                    filtersActive ? (
                      <Button variant="outline" className={OUTLINE_BUTTON} onClick={clearFilters}>Clear filters</Button>
                    ) : canEdit ? (
                      <Button onClick={() => setCreateOpen(true)}>
                        <Plus className="h-4 w-4" /> New object
                      </Button>
                    ) : null
                  }
                />
              </div>
            }
          />
          <ListPagination {...pager} itemLabel="objects" />
        </div>
      )}

      <CreateObjectDialog open={createOpen} onOpenChange={setCreateOpen} onCreate={handleCreate} takenKeys={takenKeys} />
      {deleteDialog}
    </MainScreenWrapper>
  );
}

export default CustomObjectsScreen;
