import { Composio } from "@composio/core";
import dotenv from "dotenv";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

dotenv.config({ path: ".env" });
dotenv.config({ path: ".env.example", override: false });

type JsonRecord = Record<string, unknown>;

interface CliConfig {
  toolkits: string[];
  limit: number;
  outDir: string;
  help: boolean;
}

interface FieldInfo {
  key: string;
  path: string;
  canonical: string;
  normalized: string;
  tokens: string[];
  description: string;
  type: string;
  required: boolean;
  hasDefault: boolean;
  depth: number;
}

interface ToolSummary {
  slug: string;
  name: string;
  description: string;
  toolkit: string;
  inputSchema: JsonRecord | null;
  outputSchema: JsonRecord | null;
  inputFields: FieldInfo[];
  outputFields: FieldInfo[];
  requiredInputs: FieldInfo[];
  tokens: string[];
  entityTokens: string[];
  isRetrieval: boolean;
  isMutation: boolean;
}

interface OutputRecord {
  index: number;
  toolSlug: string;
  toolkit: string;
  toolTokens: string[];
  entityTokens: string[];
  isRetrieval: boolean;
  isMutation: boolean;
  requiredInputCount: number;
  field: FieldInfo;
  source: "schema" | "semantic";
}

interface ToolDependencyEdge {
  source: string;
  target: string;
  field: string;
  score: number;
  confidence: "high" | "medium" | "low";
  reason: string;
}

interface UserInputEdge {
  source: "USER";
  target: string;
  field: string;
  reason: string;
}

interface CollapsedVisualEdge {
  source: string;
  target: string;
  score: number;
  confidence: "high" | "medium" | "low";
  fields: string[];
}

const DEFAULT_TOOLKITS = ["googlesuper", "github"];

const RETRIEVAL_TOKENS = new Set([
  "get",
  "list",
  "search",
  "find",
  "lookup",
  "retrieve",
  "fetch",
  "read",
  "query",
  "show",
  "view",
]);

const MUTATION_TOKENS = new Set([
  "create",
  "update",
  "delete",
  "remove",
  "send",
  "reply",
  "post",
  "put",
  "patch",
  "merge",
  "comment",
  "close",
  "open",
  "archive",
  "unarchive",
  "move",
]);

const TOOLKIT_TOKENS = new Set([
  "github",
  "googlesuper",
  "gmail",
  "google",
  "calendar",
  "drive",
  "docs",
  "sheets",
  "slides",
  "meet",
]);

const NOISY_REQUIRED_FIELDS = new Set([
  "page",
  "per_page",
  "limit",
  "cursor",
  "data",
  "offset",
  "sort",
  "order",
  "direction",
  "fields",
  "include",
  "expand",
  "pretty_print",
]);

const GENERIC_FIELDS = new Set(["id", "name", "title"]);

const FIELD_ALIASES: Record<string, string> = {
  thread: "thread_id",
  threadid: "thread_id",
  conversation: "thread_id",
  conversation_id: "thread_id",
  messageid: "message_id",
  msg_id: "message_id",
  repository: "repo",
  repository_name: "repo",
  repository_owner: "owner",
  email_address: "email",
  mail: "email",
  pr_number: "pull_number",
  pull_request_number: "pull_number",
  repository_full_name: "repo",
  repository_id: "repo_id",
  repository_ids: "repo_ids",
  user: "username",
  login: "username",
  organization: "org",
  organisation: "org",
  mail_address: "email",
  e_mail: "email",
};

const TOKEN_ALIASES: Record<string, string[]> = {
  repo: ["repository", "repositories"],
  repository: ["repo", "repositories"],
  repositories: ["repo", "repository"],
  org: ["organization", "organizations"],
  organization: ["org", "organizations"],
  organizations: ["org", "organization"],
  username: ["user", "users", "login", "member", "members", "collaborator"],
  user: ["username", "users", "login"],
  users: ["user", "username"],
  email: ["mail", "gmail"],
  contact: ["contacts", "people", "person"],
  contacts: ["contact", "people", "person"],
  message: ["messages"],
  messages: ["message"],
  file: ["drive", "document", "spreadsheet", "presentation"],
  document: ["docs", "doc", "file"],
  spreadsheet: ["sheet", "sheets", "file"],
  sheet: ["spreadsheet", "sheets"],
  sheets: ["sheet", "spreadsheet"],
  pull: ["pr", "request", "requests", "pulls"],
  pr: ["pull", "request"],
  issue: ["issues"],
  issues: ["issue"],
  thread: ["threads", "notification", "notifications"],
  threads: ["thread", "notification", "notifications"],
  comment: ["comments", "reply", "replies"],
  comments: ["comment", "reply", "replies"],
  tasklist: ["task", "tasks", "tasklists"],
  task: ["tasks", "tasklist"],
  calendar: ["calendars", "event", "events"],
  event: ["events", "calendar"],
  branch: ["branches", "ref", "refs"],
  ref: ["branch", "branches", "refs"],
  workflow: ["workflows", "actions"],
};

const FIELD_PRODUCER_HINTS: Record<string, string[]> = {
  owner: ["repo", "repository", "repositories", "owner", "user", "org"],
  repo: ["repo", "repository", "repositories"],
  repo_id: ["repo", "repository", "repositories"],
  repo_ids: ["repo", "repository", "repositories"],
  org: ["org", "organization", "organizations"],
  username: ["user", "users", "username", "member", "collaborator"],
  issue_number: ["issue", "issues"],
  pull_number: ["pull", "pulls", "request", "requests", "pr"],
  thread_id: ["thread", "threads", "notification", "notifications"],
  comment_id: ["comment", "comments"],
  review_id: ["review", "reviews"],
  release_id: ["release", "releases"],
  hook_id: ["hook", "webhook", "webhooks"],
  run_id: ["run", "runs", "workflow", "actions"],
  workflow_id: ["workflow", "workflows", "actions"],
  branch: ["branch", "branches", "ref", "refs"],
  ref: ["branch", "branches", "ref", "refs"],
  sha: ["commit", "commits", "sha", "ref"],
  commit_sha: ["commit", "commits", "sha"],
  calendar_id: ["calendar", "calendars"],
  event_id: ["event", "events", "calendar"],
  file_id: ["file", "files", "drive", "document", "spreadsheet", "presentation"],
  folder_id: ["folder", "folders", "drive"],
  document_id: ["document", "documents", "doc", "docs"],
  spreadsheet_id: ["spreadsheet", "spreadsheets", "sheet", "sheets"],
  sheet_id: ["sheet", "sheets", "spreadsheet"],
  message_id: ["message", "messages"],
  email: ["mail", "gmail", "message", "messages", "contact", "contacts", "people"],
  thread: ["thread", "threads"],
  label_id: ["label", "labels"],
  draft_id: ["draft", "drafts", "email", "gmail"],
  task_id: ["task", "tasks"],
  tasklist_id: ["tasklist", "tasklists", "task", "tasks"],
  album_id: ["album", "albums"],
  media_item_id: ["media", "item", "items", "photo", "photos"],
  media_item_ids: ["media", "item", "items", "photo", "photos"],
  permission_id: ["permission", "permissions"],
};

const FIELD_PRODUCER_EXCLUDED_TOKENS: Record<string, string[]> = {
  issue_number: [
    "comment",
    "comments",
    "event",
    "events",
    "label",
    "labels",
    "reaction",
    "reactions",
    "timeline",
    "type",
    "types",
    "dependencies",
    "dependency",
  ],
  pull_number: ["comment", "comments", "review", "reviews"],
};

const FIELD_SUFFIX_TOKENS = new Set([
  "id",
  "ids",
  "number",
  "name",
  "names",
  "slug",
  "sha",
  "key",
  "type",
]);

function printUsage(): void {
  console.log(`Usage: npm run graph -- [options]

Options:
  --toolkits <csv>   Toolkits to fetch (default: googlesuper,github)
  --limit <number>   Max tools to fetch (default: 1000)
  --out <dir>        Output directory (default: output)
  --help             Show this help

Examples:
  npm run graph
  npm run graph -- --toolkits googlesuper,github --out output
`);
}

function getComposioApiKey(): string | undefined {
  return process.env.COMPOSIO_API_KEY ?? process.env.COPOSIO_API_KEY;
}

function parseArgs(argv: string[]): CliConfig {
  const config: CliConfig = {
    toolkits: [...DEFAULT_TOOLKITS],
    limit: 1000,
    outDir: "output",
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg) {
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      config.help = true;
      continue;
    }
    const nextArg = argv[i + 1];
    if (arg === "--toolkits" && nextArg) {
      config.toolkits = nextArg
        .split(",")
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean);
      i += 1;
      continue;
    }
    if (arg.startsWith("--toolkits=")) {
      config.toolkits = (arg.split("=")[1] ?? "")
        .split(",")
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean);
      continue;
    }
    if (arg === "--limit" && nextArg) {
      const parsed = Number.parseInt(nextArg, 10);
      if (!Number.isNaN(parsed) && parsed > 0) {
        config.limit = parsed;
      }
      i += 1;
      continue;
    }
    if (arg.startsWith("--limit=")) {
      const parsed = Number.parseInt(arg.split("=")[1] ?? "", 10);
      if (!Number.isNaN(parsed) && parsed > 0) {
        config.limit = parsed;
      }
      continue;
    }
    if (arg === "--out" && nextArg) {
      config.outDir = nextArg.trim();
      i += 1;
      continue;
    }
    if (arg.startsWith("--out=")) {
      config.outDir = (arg.split("=")[1] ?? "").trim();
      continue;
    }
  }

  if (config.toolkits.length === 0) {
    config.toolkits = [...DEFAULT_TOOLKITS];
  }

  return config;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string");
}

function normalizeIdentifier(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/\[\]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
}

function tokenize(value: string): string[] {
  return normalizeIdentifier(value)
    .split("_")
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
}

function canonicalizeField(value: string): string {
  const normalized = normalizeIdentifier(value);
  return FIELD_ALIASES[normalized] ?? normalized;
}

function fieldDepth(pathValue: string): number {
  return pathValue.split(".").length;
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}

function inferToolkitFromSlug(slug: string): string {
  const parts = slug.split("_");
  return parts[0]?.toLowerCase() ?? "unknown";
}

function extractFieldsFromSchema(
  schema: JsonRecord | null,
  maxDepth = 5
): FieldInfo[] {
  if (!schema) {
    return [];
  }

  const map = new Map<string, FieldInfo>();

  const mergeField = (field: FieldInfo): void => {
    const existing = map.get(field.path);
    if (!existing) {
      map.set(field.path, field);
      return;
    }

    map.set(field.path, {
      ...existing,
      required: existing.required || field.required,
      hasDefault: existing.hasDefault || field.hasDefault,
      description: existing.description || field.description,
      type: existing.type || field.type,
      tokens: unique([...existing.tokens, ...field.tokens]),
    });
  };

  const walk = (
    node: unknown,
    prefix: string,
    parentRequired: boolean,
    depth: number
  ): void => {
    if (!isRecord(node) || depth > maxDepth) {
      return;
    }

    const requiredHere = new Set(asStringArray(node.required));
    const properties = isRecord(node.properties) ? node.properties : null;

    if (properties) {
      for (const [rawKey, childUnknown] of Object.entries(properties)) {
        const key = rawKey.trim();
        if (!key) {
          continue;
        }

        const child = isRecord(childUnknown) ? childUnknown : {};
        const pathValue = prefix ? `${prefix}.${key}` : key;
        const required = parentRequired || requiredHere.has(key);
        const hasDefault = Object.prototype.hasOwnProperty.call(child, "default");

        const normalized = normalizeIdentifier(key);
        const canonical = canonicalizeField(key);
        const description = asString(child.description) ?? "";
        const type =
          asString(child.type) ??
          (isRecord(child.properties)
            ? "object"
            : isRecord(child.items)
            ? "array"
            : "");

        mergeField({
          key,
          path: pathValue,
          canonical,
          normalized,
          tokens: tokenize(canonical),
          description,
          type,
          required,
          hasDefault,
          depth: fieldDepth(pathValue),
        });

        const childType = asString(child.type);
        if (
          childType === "object" ||
          isRecord(child.properties) ||
          Array.isArray(child.anyOf) ||
          Array.isArray(child.oneOf) ||
          Array.isArray(child.allOf)
        ) {
          walk(child, pathValue, required, depth + 1);
        }

        if (childType === "array" && isRecord(child.items)) {
          walk(child.items, `${pathValue}[]`, required, depth + 1);
        }
      }
    }

    for (const compositeKey of ["anyOf", "oneOf", "allOf"] as const) {
      const variants = node[compositeKey];
      if (!Array.isArray(variants)) {
        continue;
      }
      for (const variant of variants) {
        walk(variant, prefix, parentRequired, depth + 1);
      }
    }
  };

  walk(schema, "", false, 0);
  return [...map.values()];
}

function summarizeTool(rawTool: JsonRecord): ToolSummary | null {
  const slug = asString(rawTool.slug) ?? asString(rawTool.name);
  if (!slug) {
    return null;
  }

  const name = asString(rawTool.name) ?? slug;
  const description = asString(rawTool.description) ?? "";

  const toolkitRecord = isRecord(rawTool.toolkit) ? rawTool.toolkit : null;
  const toolkitFromSchema = toolkitRecord ? asString(toolkitRecord.slug) : null;
  const toolkit = (toolkitFromSchema ?? inferToolkitFromSlug(slug)).toLowerCase();

  const inputSchema = isRecord(rawTool.inputParameters)
    ? rawTool.inputParameters
    : null;
  const outputSchema = isRecord(rawTool.outputParameters)
    ? rawTool.outputParameters
    : null;

  const inputFields = extractFieldsFromSchema(inputSchema);
  const outputFields = extractFieldsFromSchema(outputSchema);

  const requiredInputs = inputFields.filter(
    (field) =>
      field.required &&
      !field.hasDefault &&
      field.depth === 1 &&
      !NOISY_REQUIRED_FIELDS.has(field.canonical)
  );

  const tokens = tokenize(slug);
  const isRetrieval = tokens.some((token) => RETRIEVAL_TOKENS.has(token));
  const isMutation = tokens.some((token) => MUTATION_TOKENS.has(token));

  const entityTokens = tokens.filter(
    (token) =>
      !RETRIEVAL_TOKENS.has(token) &&
      !MUTATION_TOKENS.has(token) &&
      !TOOLKIT_TOKENS.has(token) &&
      token.length > 1
  );

  return {
    slug,
    name,
    description,
    toolkit,
    inputSchema,
    outputSchema,
    inputFields,
    outputFields,
    requiredInputs,
    tokens,
    entityTokens,
    isRetrieval,
    isMutation,
  };
}

function intersection(itemsA: string[], itemsB: string[]): string[] {
  const setB = new Set(itemsB);
  return itemsA.filter((item) => setB.has(item));
}

function expandTokenSet(tokens: string[]): Set<string> {
  const expanded = new Set(tokens);
  for (const token of tokens) {
    for (const alias of TOKEN_ALIASES[token] ?? []) {
      expanded.add(alias);
    }
  }
  return expanded;
}

function meaningfulFieldTokens(field: FieldInfo): string[] {
  return field.tokens.filter((token) => !FIELD_SUFFIX_TOKENS.has(token));
}

function toolHasAnyToken(tool: ToolSummary, hints: string[]): boolean {
  const expandedToolTokens = expandTokenSet([
    ...tool.tokens,
    ...tool.entityTokens,
  ]);

  return hints.some((hint) => {
    const expandedHint = expandTokenSet([hint]);
    return [...expandedHint].some((token) => expandedToolTokens.has(token));
  });
}

function isProducerLike(tool: ToolSummary): boolean {
  return (
    tool.isRetrieval ||
    tool.tokens.includes("create") ||
    tool.tokens.includes("copy") ||
    tool.tokens.includes("import") ||
    tool.tokens.includes("duplicate")
  );
}

function fieldIsLikelyProducedByTool(field: FieldInfo, tool: ToolSummary): boolean {
  if (!isProducerLike(tool)) {
    return false;
  }

  const excludedTokens = FIELD_PRODUCER_EXCLUDED_TOKENS[field.canonical] ?? [];
  if (excludedTokens.some((token) => tool.tokens.includes(token))) {
    return false;
  }

  const hints = FIELD_PRODUCER_HINTS[field.canonical];
  if (hints && toolHasAnyToken(tool, hints)) {
    return true;
  }

  const fieldTokens = meaningfulFieldTokens(field);
  if (fieldTokens.length === 0) {
    return false;
  }

  const expandedToolTokens = expandTokenSet([
    ...tool.tokens,
    ...tool.entityTokens,
  ]);

  return fieldTokens.every((token) => {
    const expandedFieldToken = expandTokenSet([token]);
    return [...expandedFieldToken].some((expandedToken) =>
      expandedToolTokens.has(expandedToken)
    );
  });
}

function syntheticFieldInfo(canonical: string): FieldInfo {
  return {
    key: canonical,
    path: `semantic.${canonical}`,
    canonical,
    normalized: normalizeIdentifier(canonical),
    tokens: tokenize(canonical),
    description: "Inferred from the tool name/description as a likely produced value.",
    type: canonical.endsWith("_id") || canonical.endsWith("_number") ? "integer|string" : "string",
    required: false,
    hasDefault: false,
    depth: 1,
  };
}

function buildOutputRecords(
  tools: ToolSummary[],
  requiredFieldUniverse: Set<string>
): OutputRecord[] {
  const records: OutputRecord[] = [];

  for (const tool of tools) {
    const seen = new Set<string>();
    const fieldsRequiredBySameTool = new Set(
      tool.requiredInputs.map((field) => field.canonical)
    );
    for (const field of tool.outputFields) {
      if (!field.canonical) {
        continue;
      }
      if (field.depth > 2) {
        continue;
      }

      const keepBecauseRequired = requiredFieldUniverse.has(field.canonical);
      const keepBecauseHighSignal =
        field.canonical.endsWith("_id") ||
        field.canonical === "id" ||
        field.canonical === "email";

      if (!keepBecauseRequired && !keepBecauseHighSignal) {
        continue;
      }

      const uniqueKey = `${tool.slug}:${field.path}:${field.canonical}`;
      if (seen.has(uniqueKey)) {
        continue;
      }
      seen.add(uniqueKey);

      records.push({
        index: records.length,
        toolSlug: tool.slug,
        toolkit: tool.toolkit,
        toolTokens: tool.tokens,
        entityTokens: tool.entityTokens,
        isRetrieval: tool.isRetrieval,
        isMutation: tool.isMutation,
        requiredInputCount: tool.requiredInputs.length,
        field,
        source: "schema",
      });
    }

    for (const canonical of requiredFieldUniverse) {
      if (GENERIC_FIELDS.has(canonical) || NOISY_REQUIRED_FIELDS.has(canonical)) {
        continue;
      }
      if (fieldsRequiredBySameTool.has(canonical)) {
        continue;
      }

      const field = syntheticFieldInfo(canonical);
      if (!fieldIsLikelyProducedByTool(field, tool)) {
        continue;
      }

      const uniqueKey = `${tool.slug}:semantic:${field.canonical}`;
      if (seen.has(uniqueKey)) {
        continue;
      }
      seen.add(uniqueKey);

      records.push({
        index: records.length,
        toolSlug: tool.slug,
        toolkit: tool.toolkit,
        toolTokens: tool.tokens,
        entityTokens: tool.entityTokens,
        isRetrieval: tool.isRetrieval,
        isMutation: tool.isMutation,
        requiredInputCount: tool.requiredInputs.length,
        field,
        source: "semantic",
      });
    }
  }

  return records;
}

function buildOutputIndexes(records: OutputRecord[]): {
  byCanonical: Map<string, number[]>;
  byToken: Map<string, number[]>;
} {
  const byCanonical = new Map<string, number[]>();
  const byToken = new Map<string, number[]>();

  for (const record of records) {
    const canonicalKey = record.field.canonical;
    if (!byCanonical.has(canonicalKey)) {
      byCanonical.set(canonicalKey, []);
    }
    byCanonical.get(canonicalKey)?.push(record.index);

    for (const token of record.field.tokens) {
      if (!byToken.has(token)) {
        byToken.set(token, []);
      }
      byToken.get(token)?.push(record.index);
    }
  }

  return { byCanonical, byToken };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function confidenceFromScore(score: number): "high" | "medium" | "low" {
  if (score >= 0.85) {
    return "high";
  }
  if (score >= 0.7) {
    return "medium";
  }
  return "low";
}

function scoreCandidate(
  inputField: FieldInfo,
  consumer: ToolSummary,
  producer: OutputRecord
): { score: number; reason: string } {
  let score = 0;
  const reasons: string[] = [];

  const exactField = producer.field.canonical === inputField.canonical;
  if (exactField) {
    score += producer.source === "schema" ? 0.78 : 0.58;
    reasons.push(
      producer.source === "schema"
        ? "exact schema field match"
        : "semantic producer hint"
    );
  }

  const fieldTokenOverlap = intersection(
    inputField.tokens,
    producer.field.tokens
  );
  if (!exactField && fieldTokenOverlap.length > 0) {
    score += Math.min(0.42, fieldTokenOverlap.length * 0.18);
    reasons.push(`field overlap: ${fieldTokenOverlap.join(",")}`);
  }

  const producerEntityOverlap = intersection(
    inputField.tokens.filter((token) => token !== "id"),
    producer.entityTokens
  );
  if (producerEntityOverlap.length > 0) {
    score += Math.min(0.2, producerEntityOverlap.length * 0.08);
    reasons.push(`entity overlap: ${producerEntityOverlap.join(",")}`);
  }

  const crossToolEntityOverlap = intersection(
    consumer.entityTokens,
    producer.entityTokens
  );
  if (crossToolEntityOverlap.length > 0) {
    score += Math.min(0.14, crossToolEntityOverlap.length * 0.05);
    reasons.push(`tool context overlap: ${crossToolEntityOverlap.join(",")}`);
  }

  if (producer.toolkit === consumer.toolkit) {
    score += 0.12;
  } else {
    score -= 0.14;
  }

  if (producer.isRetrieval) {
    score += 0.08;
    reasons.push("producer is retrieval-like");
  }

  if (producer.requiredInputCount === 0) {
    score += 0.08;
    reasons.push("producer has no required inputs");
  } else if (producer.requiredInputCount <= 2) {
    score += 0.03;
  } else {
    score -= 0.03;
  }

  if (producer.source === "semantic") {
    score -= 0.02;
  }

  if (
    inputField.canonical.endsWith("_id") &&
    producer.field.canonical.endsWith("_id")
  ) {
    score += 0.05;
  }

  if (producer.isMutation) {
    score -= 0.06;
  }

  if (inputField.canonical === "id" && producer.field.canonical === "id") {
    score -= 0.2;
  }

  if (consumer.slug === producer.toolSlug) {
    score = 0;
  }

  return {
    score: clamp(score, 0, 0.99),
    reason: reasons.join("; "),
  };
}

function inferDependencies(
  tools: ToolSummary[],
  outputRecords: OutputRecord[],
  indexes: { byCanonical: Map<string, number[]>; byToken: Map<string, number[]> }
): { toolEdges: ToolDependencyEdge[]; userEdges: UserInputEdge[] } {
  const toolEdges: ToolDependencyEdge[] = [];
  const userEdges: UserInputEdge[] = [];

  const toolBySlug = new Map(tools.map((tool) => [tool.slug, tool]));

  for (const consumer of tools) {
    for (const requiredField of consumer.requiredInputs) {
      if (!requiredField.canonical) {
        continue;
      }
      if (GENERIC_FIELDS.has(requiredField.canonical)) {
        userEdges.push({
          source: "USER",
          target: consumer.slug,
          field: requiredField.canonical,
          reason: "Generic field is usually user-specified",
        });
        continue;
      }

      const candidateIndexes = new Set<number>();

      const directMatches = indexes.byCanonical.get(requiredField.canonical) ?? [];
      for (const idx of directMatches) {
        candidateIndexes.add(idx);
      }

      for (const token of requiredField.tokens) {
        const tokenMatches = indexes.byToken.get(token) ?? [];
        for (const idx of tokenMatches) {
          candidateIndexes.add(idx);
        }
      }

      const bestByProducer = new Map<string, ToolDependencyEdge>();

      for (const candidateIndex of candidateIndexes) {
        const producer = outputRecords[candidateIndex];
        if (!producer || producer.toolSlug === consumer.slug) {
          continue;
        }

        const producerTool = toolBySlug.get(producer.toolSlug);
        if (!producerTool) {
          continue;
        }

        const { score, reason } = scoreCandidate(requiredField, consumer, producer);
        if (score < 0.45) {
          continue;
        }

        const edge: ToolDependencyEdge = {
          source: producer.toolSlug,
          target: consumer.slug,
          field: requiredField.canonical,
          score,
          confidence: confidenceFromScore(score),
          reason: reason || "schema-based field match",
        };

        const existing = bestByProducer.get(producer.toolSlug);
        if (!existing || edge.score > existing.score) {
          bestByProducer.set(producer.toolSlug, edge);
        }
      }

      const selected = [...bestByProducer.values()]
        .sort((a, b) => b.score - a.score)
        .filter((edge) => edge.score >= 0.7)
        .slice(0, 3);

      if (selected.length === 0) {
        userEdges.push({
          source: "USER",
          target: consumer.slug,
          field: requiredField.canonical,
          reason: "No high-confidence producer found",
        });
        continue;
      }

      toolEdges.push(...selected);
    }
  }

  return { toolEdges, userEdges };
}

function collapseVisualEdges(edges: ToolDependencyEdge[]): CollapsedVisualEdge[] {
  const map = new Map<string, CollapsedVisualEdge>();

  for (const edge of edges) {
    const key = `${edge.source}->${edge.target}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        source: edge.source,
        target: edge.target,
        score: edge.score,
        confidence: edge.confidence,
        fields: [edge.field],
      });
      continue;
    }

    existing.score = Math.max(existing.score, edge.score);
    existing.fields = unique([...existing.fields, edge.field]);
    if (confidenceFromScore(existing.score) === "high") {
      existing.confidence = "high";
    } else if (
      confidenceFromScore(existing.score) === "medium" &&
      existing.confidence === "low"
    ) {
      existing.confidence = "medium";
    }
  }

  return [...map.values()].sort((a, b) => b.score - a.score);
}

function mermaidNodeId(slug: string): string {
  return slug.replace(/[^a-zA-Z0-9_]/g, "_");
}

function createMermaid(
  tools: ToolSummary[],
  visualEdges: CollapsedVisualEdge[]
): string {
  const lines: string[] = ["graph LR"];
  const topEdges = visualEdges.slice(0, 300);

  const usedSlugs = new Set<string>();
  for (const edge of topEdges) {
    usedSlugs.add(edge.source);
    usedSlugs.add(edge.target);
  }

  for (const tool of tools) {
    if (!usedSlugs.has(tool.slug)) {
      continue;
    }
    const id = mermaidNodeId(tool.slug);
    const label = tool.slug.replace(/"/g, '\\"');
    lines.push(`  ${id}["${label}"]`);
  }

  for (const edge of topEdges) {
    const source = mermaidNodeId(edge.source);
    const target = mermaidNodeId(edge.target);
    const fields =
      edge.fields.length > 2
        ? `${edge.fields.slice(0, 2).join(", ")} +${edge.fields.length - 2}`
        : edge.fields.join(", ");
    const label = `${fields} (${edge.score.toFixed(2)})`.replace(/"/g, '\\"');
    lines.push(`  ${source} -- "${label}" --> ${target}`);
  }

  return `${lines.join("\n")}\n`;
}

function createHtmlVisualization(
  tools: ToolSummary[],
  visualEdges: CollapsedVisualEdge[],
  toolkits: string[]
): string {
  const nodes = tools.map((tool) => ({
    id: tool.slug,
    label: tool.slug,
    group: tool.toolkit,
    title: `<b>${tool.slug}</b><br/>Toolkit: ${tool.toolkit}<br/>${tool.description || ""}`,
  }));

  const edges = visualEdges.map((edge) => {
    const fieldText =
      edge.fields.length > 3
        ? `${edge.fields.slice(0, 3).join(", ")} +${edge.fields.length - 3}`
        : edge.fields.join(", ");
    const color =
      edge.confidence === "high"
        ? "#1b9e77"
        : edge.confidence === "medium"
        ? "#d95f02"
        : "#7570b3";

    return {
      from: edge.source,
      to: edge.target,
      label: `${fieldText} (${edge.score.toFixed(2)})`,
      title: `Confidence: ${edge.confidence}`,
      color,
      width: 1 + edge.score * 3,
      arrows: "to",
      smooth: false,
    };
  });

  const payload = JSON.stringify({ nodes, edges, toolkits }).replace(
    /</g,
    "\\u003c"
  );

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Composio Dependency Graph</title>
  <style>
    :root {
      --bg: #f6f4ee;
      --panel: #fffdf8;
      --ink: #1f2724;
      --muted: #5a6962;
      --line: #d7d2c3;
      --accent: #1f6b59;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: "IBM Plex Sans", "Segoe UI", sans-serif;
      color: var(--ink);
      background:
        radial-gradient(circle at 15% 10%, #e9e2d1 0, transparent 35%),
        radial-gradient(circle at 90% 0%, #d5e6df 0, transparent 30%),
        var(--bg);
    }
    .wrap {
      max-width: 1400px;
      margin: 0 auto;
      padding: 20px;
      display: grid;
      grid-template-columns: 320px 1fr;
      gap: 16px;
      min-height: 100vh;
    }
    .panel {
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: 14px;
      box-shadow: 0 10px 20px rgba(31, 39, 36, 0.05);
      padding: 14px;
    }
    h1 {
      margin: 0 0 10px 0;
      font-family: "Space Grotesk", "Segoe UI", sans-serif;
      font-size: 22px;
      letter-spacing: 0.2px;
    }
    .meta {
      color: var(--muted);
      font-size: 14px;
      line-height: 1.5;
    }
    .legend {
      margin-top: 14px;
      display: grid;
      gap: 8px;
      font-size: 13px;
    }
    .chip {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .swatch {
      width: 16px;
      height: 4px;
      border-radius: 999px;
    }
    #network {
      height: calc(100vh - 40px);
      border-radius: 14px;
      border: 1px solid var(--line);
      background: #fff;
    }
    @media (max-width: 960px) {
      .wrap {
        grid-template-columns: 1fr;
      }
      #network {
        height: 70vh;
      }
    }
  </style>
</head>
<body>
  <main class="wrap">
    <aside class="panel">
      <h1>Tool Dependency Graph</h1>
      <div class="meta" id="meta"></div>
      <div class="legend">
        <div class="chip"><span class="swatch" style="background:#1b9e77"></span> High confidence</div>
        <div class="chip"><span class="swatch" style="background:#d95f02"></span> Medium confidence</div>
        <div class="chip"><span class="swatch" style="background:#7570b3"></span> Low confidence</div>
      </div>
      <p class="meta" style="margin-top:14px;">
        Node = tool. Edge = "producer tool can provide data required by consumer tool".
      </p>
    </aside>
    <section id="network"></section>
  </main>

  <script src="https://cdn.jsdelivr.net/npm/vis-network@9.1.9/standalone/umd/vis-network.min.js"></script>
  <script>
    const payload = ${payload};
    document.getElementById("meta").innerHTML = [
      "Toolkits: " + payload.toolkits.join(", "),
      "Tools: " + payload.nodes.length,
      "Dependencies: " + payload.edges.length
    ].join("<br/>");

    const nodes = new vis.DataSet(payload.nodes);
    const edges = new vis.DataSet(payload.edges);

    const network = new vis.Network(
      document.getElementById("network"),
      { nodes, edges },
      {
        autoResize: true,
        interaction: { hover: true, navigationButtons: true },
        physics: {
          enabled: true,
          stabilization: { iterations: 200 },
          barnesHut: { gravitationalConstant: -4600, springLength: 170, springConstant: 0.04 }
        },
        nodes: {
          shape: "dot",
          size: 16,
          borderWidth: 1,
          color: {
            background: "#f2f7f5",
            border: "#1f6b59",
            highlight: { background: "#e7fff8", border: "#1f6b59" }
          },
          font: { size: 12, face: "IBM Plex Sans" }
        },
        edges: {
          font: { size: 10, align: "middle", face: "IBM Plex Sans" },
          smooth: { enabled: false }
        },
        groups: {
          googlesuper: { color: { background: "#f5fbe8", border: "#567a00" } },
          github: { color: { background: "#eef4ff", border: "#214f9e" } }
        }
      }
    );

    network.once("stabilizationIterationsDone", () => {
      network.fit({ animation: { duration: 600, easingFunction: "easeInOutQuad" } });
    });
  </script>
</body>
</html>`;
}

function createSummaryMarkdown(params: {
  toolkits: string[];
  tools: ToolSummary[];
  toolEdges: ToolDependencyEdge[];
  userEdges: UserInputEdge[];
  visualEdges: CollapsedVisualEdge[];
}): string {
  const { toolkits, tools, toolEdges, userEdges, visualEdges } = params;

  const toolkitCounts = tools.reduce<Record<string, number>>((acc, tool) => {
    acc[tool.toolkit] = (acc[tool.toolkit] ?? 0) + 1;
    return acc;
  }, {});

  const topEdges = toolEdges.slice().sort((a, b) => b.score - a.score).slice(0, 20);
  const spotChecks = [
    {
      label: "Reply to an email thread",
      producer: "GOOGLESUPER_LIST_THREADS",
      consumer: "GOOGLESUPER_REPLY_TO_THREAD",
      field: "thread_id",
    },
    {
      label: "Resolve an email/contact before permission lookup",
      producer: "GOOGLESUPER_GET_CONTACTS",
      consumer: "GOOGLESUPER_GET_PERMISSION_ID_FOR_EMAIL",
      field: "email",
    },
    {
      label: "Act on a GitHub issue after listing issues",
      producer: "GITHUB_LIST_REPOSITORY_ISSUES",
      consumer: "GITHUB_ADD_ASSIGNEES_TO_AN_ISSUE",
      field: "issue_number",
    },
  ]
    .map((check) => {
      const edge = toolEdges.find(
        (candidate) =>
          candidate.source === check.producer &&
          candidate.target === check.consumer &&
          candidate.field === check.field
      );
      return edge ? { ...check, edge } : null;
    })
    .filter(
      (
        check
      ): check is {
        label: string;
        producer: string;
        consumer: string;
        field: string;
        edge: ToolDependencyEdge;
      } => check !== null
    );

  const lines: string[] = [
    "# Dependency Graph Summary",
    "",
    `Generated at: ${new Date().toISOString()}`,
    `Toolkits: ${toolkits.join(", ")}`,
    "",
    "## Counts",
    "",
    `- Tools: ${tools.length}`,
    `- Tool-to-tool dependency edges: ${toolEdges.length}`,
    `- Collapsed visual edges: ${visualEdges.length}`,
    `- User-input requirements: ${userEdges.length}`,
    "",
    "Toolkit distribution:",
    ...Object.entries(toolkitCounts).map(
      ([toolkit, count]) => `- ${toolkit}: ${count}`
    ),
    "",
    "## Assignment Spot Checks",
    "",
    "| Use case | Producer | Consumer | Field | Score |",
    "|---|---|---|---|---:|",
    ...spotChecks.map(
      (check) =>
        `| ${check.label} | ${check.producer} | ${check.consumer} | ${
          check.field
        } | ${check.edge.score.toFixed(2)} |`
    ),
    "",
    "## Strongest Inferred Dependencies",
    "",
    "| Producer | Consumer | Field | Score | Confidence |",
    "|---|---|---|---:|---|",
    ...topEdges.map(
      (edge) =>
        `| ${edge.source} | ${edge.target} | ${edge.field} | ${edge.score.toFixed(
          2
        )} | ${edge.confidence} |`
    ),
    "",
    "## Notes",
    "",
    "- Edge confidence is heuristic, using schema fields plus semantic matching from tool names.",
    "- A user-input edge means no high-confidence tool producer was detected for that required field.",
    "",
  ];

  return lines.join("\n");
}

async function main(): Promise<void> {
  const config = parseArgs(process.argv.slice(2));
  if (config.help) {
    printUsage();
    return;
  }

  const composioApiKey = getComposioApiKey();

  if (!composioApiKey) {
    throw new Error(
      "Missing COMPOSIO_API_KEY. Create a private .env with COMPOSIO_API_KEY=... (COPOSIO_API_KEY is also accepted as a typo fallback)."
    );
  }

  const composio = new Composio({
    apiKey: composioApiKey,
    toolkitVersions: "latest",
  });

  const rawToolBatches = await Promise.all(
    config.toolkits.map((toolkit) =>
      composio.tools.getRawComposioTools({
        toolkits: [toolkit],
        limit: config.limit,
      })
    )
  );

  const dedupedTools = new Map<string, unknown>();
  for (const batch of rawToolBatches) {
    const toolsInBatch = Array.isArray(batch) ? batch : [];
    for (const tool of toolsInBatch) {
      if (!isRecord(tool)) {
        continue;
      }
      const slug = asString(tool.slug);
      if (!slug) {
        continue;
      }
      dedupedTools.set(slug, tool);
    }
  }

  const toolItems = [...dedupedTools.values()];
  const tools = toolItems
    .map((tool) => (isRecord(tool) ? summarizeTool(tool) : null))
    .filter((tool): tool is ToolSummary => tool !== null);

  const requiredFieldUniverse = new Set<string>();
  for (const tool of tools) {
    for (const field of tool.requiredInputs) {
      requiredFieldUniverse.add(field.canonical);
    }
  }

  const outputRecords = buildOutputRecords(tools, requiredFieldUniverse);
  const outputIndexes = buildOutputIndexes(outputRecords);
  const { toolEdges, userEdges } = inferDependencies(
    tools,
    outputRecords,
    outputIndexes
  );

  const visualEdges = collapseVisualEdges(toolEdges);
  const mermaid = createMermaid(tools, visualEdges);
  const html = createHtmlVisualization(tools, visualEdges, config.toolkits);

  const toolNodes = tools.map((tool) => ({
    id: tool.slug,
    label: tool.slug,
    type: "tool",
    toolkit: tool.toolkit,
  }));

  const fieldNodes = [...requiredFieldUniverse].map((field) => ({
    id: `field:${field}`,
    label: field,
    type: "field",
  }));

  const produceEdges = outputRecords
    .filter((record) => requiredFieldUniverse.has(record.field.canonical))
    .map((record) => ({
      source: record.toolSlug,
      target: `field:${record.field.canonical}`,
      type: "produces",
      field: record.field.canonical,
    }));

  const requireEdges = tools.flatMap((tool) =>
    tool.requiredInputs.map((requiredField) => ({
      source: `field:${requiredField.canonical}`,
      target: tool.slug,
      type: "requires",
      field: requiredField.canonical,
    }))
  );

  const graphPayload = {
    generatedAt: new Date().toISOString(),
    toolkits: config.toolkits,
    stats: {
      rawToolsFetched: toolItems.length,
      summarizedTools: tools.length,
      requiredFieldCount: requiredFieldUniverse.size,
      toolDependencyEdges: toolEdges.length,
      userInputEdges: userEdges.length,
      visualEdges: visualEdges.length,
    },
    tools: tools.map((tool) => ({
      slug: tool.slug,
      name: tool.name,
      toolkit: tool.toolkit,
      description: tool.description,
      requiredInputs: tool.requiredInputs.map((field) => ({
        key: field.key,
        canonical: field.canonical,
        description: field.description,
        type: field.type,
      })),
      outputFields: tool.outputFields.map((field) => ({
        key: field.key,
        path: field.path,
        canonical: field.canonical,
        type: field.type,
      })),
    })),
    dependencyEdges: toolEdges,
    userInputEdges: userEdges,
    visualEdges,
    dataFlowGraph: {
      nodes: [...toolNodes, ...fieldNodes],
      edges: [...produceEdges, ...requireEdges],
    },
  };

  const outDir = path.resolve(process.cwd(), config.outDir);
  await mkdir(outDir, { recursive: true });

  await Promise.all([
    writeFile(
      path.join(outDir, "raw_tools.json"),
      JSON.stringify(toolItems, null, 2),
      "utf-8"
    ),
    writeFile(
      path.join(outDir, "dependency_graph.json"),
      JSON.stringify(graphPayload, null, 2),
      "utf-8"
    ),
    writeFile(path.join(outDir, "dependency_graph.mmd"), mermaid, "utf-8"),
    writeFile(path.join(outDir, "dependency_graph.html"), html, "utf-8"),
    writeFile(
      path.join(outDir, "summary.md"),
      createSummaryMarkdown({
        toolkits: config.toolkits,
        tools,
        toolEdges,
        userEdges,
        visualEdges,
      }),
      "utf-8"
    ),
  ]);

  console.log(`Done. Output written to: ${outDir}`);
  console.log(
    [
      `Tools: ${tools.length}`,
      `Required fields: ${requiredFieldUniverse.size}`,
      `Dependencies: ${toolEdges.length}`,
      `Visual edges: ${visualEdges.length}`,
      `User inputs: ${userEdges.length}`,
    ].join(" | ")
  );
}

await main();
