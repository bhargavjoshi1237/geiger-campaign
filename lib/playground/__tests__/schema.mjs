// Reads the tables out of supabase/migrations so tests can hold the seed to the real columns, checks and references.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const DIR = path.join(process.cwd(), "supabase", "migrations");
const CONSTRAINT_WORDS = new Set(["constraint", "primary", "unique", "check", "foreign", "exclude", "like"]);

// Splits on top-level commas, ignoring those inside brackets or quotes.
function splitTop(input) {
  const parts = [];
  let depth = 0;
  let quoted = false;
  let current = "";
  for (const ch of input) {
    if (ch === "'") quoted = !quoted;
    if (!quoted && ch === "(") depth += 1;
    if (!quoted && ch === ")") depth -= 1;
    if (!quoted && depth === 0 && ch === ",") {
      parts.push(current.trim());
      current = "";
    } else current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

// The text inside the bracket that opens at `open`.
function insideBrackets(sql, open) {
  let depth = 0;
  let quoted = false;
  for (let i = open; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === "'") quoted = !quoted;
    if (quoted) continue;
    if (ch === "(") depth += 1;
    if (ch === ")") {
      depth -= 1;
      if (depth === 0) return sql.slice(open + 1, i);
    }
  }
  return "";
}

function quotedList(text) {
  return [...text.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1].replace(/''/g, "'"));
}

// `status in ('a', 'b')` anywhere in a check, one entry per column.
function readChecks(text, table) {
  for (const match of text.matchAll(/(\w+)\s+in\s*\(([^()]*)\)/gi)) {
    const values = quotedList(match[2]);
    if (values.length && !(match[1] in table.checks)) table.checks[match[1]] = values;
  }
}

// The literal a column defaults to; undefined for functions such as now() and for no default.
function readDefault(rest, type) {
  const literal = rest.match(/\bdefault\s+('(?:[^']|'')*'|-?\d+(?:\.\d+)?|true|false)/i)?.[1];
  if (literal === undefined) return undefined;
  if (/^(true|false)$/i.test(literal)) return literal.toLowerCase() === "true";
  if (!literal.startsWith("'")) return Number(literal);
  const text = literal.slice(1, -1).replace(/''/g, "'");
  if (type.endsWith("[]")) return text.replace(/^\{|\}$/g, "").split(",").filter(Boolean);
  return type === "jsonb" ? JSON.parse(text) : text;
}

function readColumn(definition, table) {
  const match = definition.match(/^"?(\w+)"?\s+([\s\S]+)$/);
  if (!match) return;
  const [, name, rest] = match;
  const reference = rest.match(/references\s+(\w+)\.(\w+)/i);
  const type = rest.match(/^[a-z_]+(?:\s*\([^)]*\))?(?:\[\])?/i)?.[0].toLowerCase() ?? "";
  table.columns[name] = {
    type,
    required: /\bnot null\b/i.test(rest) || /\bprimary key\b/i.test(rest),
    hasDefault: /\bdefault\b/i.test(rest),
    defaultValue: readDefault(rest, type),
    references: reference ? { schema: reference[1], table: reference[2] } : null,
  };
  const check = rest.search(/\bcheck\s*\(/i);
  if (check >= 0) readChecks(insideBrackets(rest, rest.indexOf("(", check)), table);
}

function readMigration(source, tables) {
  const up = source.split(/^-- @down/m)[0].replace(/--[^\n]*/g, "");

  for (const match of up.matchAll(/create table if not exists (\w+)\.(\w+)\s*\(/gi)) {
    const [, schema, name] = match;
    const table = (tables[`${schema}.${name}`] ??= { schema, name, columns: {}, checks: {}, uniques: [] });
    for (const definition of splitTop(insideBrackets(up, match.index + match[0].length - 1))) {
      const first = definition.match(/^\w+/)?.[0].toLowerCase();
      if (!CONSTRAINT_WORDS.has(first)) readColumn(definition, table);
      else if (/\bcheck\b/i.test(definition)) readChecks(definition, table);
      const unique = definition.match(/^(?:constraint \w+ )?(?:unique|primary key)\s*\(([^)]*)\)/i);
      if (unique) table.uniques.push(unique[1].split(",").map((c) => c.trim()));
    }
  }

  for (const match of up.matchAll(/alter table (?:if exists )?(\w+)\.(\w+)\s+add column if not exists ([^;]+);/gi)) {
    const table = tables[`${match[1]}.${match[2]}`];
    if (table) readColumn(match[3].trim(), table);
  }
}

/** { "campaign.contacts": { schema, name, columns: { email: { type, required, hasDefault, references } }, checks, uniques } } */
export function readSchema() {
  const tables = {};
  for (const file of readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort()) {
    readMigration(readFileSync(path.join(DIR, file), "utf8"), tables);
  }
  return tables;
}

/** What is wrong with a table's rows, as "table.column: what": unknown or missing columns, empty required ones, values a check forbids. */
export function rowProblems(name, rows, table) {
  if (!table) return [`${name}: not in the migrations`];
  const problems = [];
  for (const row of rows) {
    for (const column of Object.keys(row)) if (!table.columns[column]) problems.push(`${name}.${column}: no such column`);
    for (const [column, { required }] of Object.entries(table.columns)) {
      if (!(column in row)) problems.push(`${name}.${column}: left out`);
      else if (required && row[column] == null) problems.push(`${name}.${column}: empty but required`);
    }
    for (const [column, allowed] of Object.entries(table.checks)) {
      if (row[column] != null && !allowed.includes(row[column])) problems.push(`${name}.${column}: "${row[column]}" isn't allowed`);
    }
  }
  return problems;
}
