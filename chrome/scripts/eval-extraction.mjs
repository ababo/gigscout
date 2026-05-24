import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { diff } from "jsondiffpatch";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(scriptDir, "..");

const NUMERIC_OLLAMA_OPTIONS = [
  "temperature",
  "seed",
  "top_k",
  "top_p",
  "min_p",
  "mirostat",
  "repeat_penalty",
  "num_thread",
  "num_ctx",
  "num_predict",
  "num_gpu",
  "mirostat_tau",
  "mirostat_eta",
];

function format(template, vars) {
  return template.replace(/\{(\w+)\}/g, (_, key) =>
    key in vars ? String(vars[key]) : `{${key}}`,
  );
}

function formatLocalIsoDateTime(date = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  const timezoneOffsetMinutes = -date.getTimezoneOffset();
  const sign = timezoneOffsetMinutes >= 0 ? "+" : "-";
  const absoluteOffsetMinutes = Math.abs(timezoneOffsetMinutes);
  const offsetHours = pad(Math.floor(absoluteOffsetMinutes / 60));
  const offsetMinutes = pad(absoluteOffsetMinutes % 60);

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${sign}${offsetHours}:${offsetMinutes}`;
}

function normalizeJsonValue(value) {
  if (typeof value === "string") {
    return value.trim().replace(/\s+/g, " ");
  }

  if (Array.isArray(value)) {
    return value.map(normalizeJsonValue);
  }

  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, normalizeJsonValue(entry)]),
    );
  }

  return value;
}

function getFieldWeight(path, fieldWeights) {
  return fieldWeights[path] ?? 1;
}

function flattenDiff(delta, path = "", out = []) {
  if (!delta || typeof delta !== "object") {
    return out;
  }

  for (const [key, value] of Object.entries(delta)) {
    if (key === "_t") {
      continue;
    }

    const nextPath = path ? `${path}.${key}` : key;

    if (Array.isArray(value)) {
      out.push(nextPath);
      continue;
    }

    flattenDiff(value, nextPath, out);
  }

  return out;
}

function flattenExpectedPaths(obj, path = "", out = []) {
  if (obj === null || obj === undefined) {
    return out;
  }

  if (typeof obj !== "object" || Array.isArray(obj)) {
    out.push(path);
    return out;
  }

  for (const [key, value] of Object.entries(obj)) {
    const nextPath = path ? `${path}.${key}` : key;
    flattenExpectedPaths(value, nextPath, out);
  }

  return out;
}

function isFieldChanged(field, changedFields) {
  if (changedFields.has(field)) {
    return true;
  }

  const prefix = `${field}.`;
  for (const changedField of changedFields) {
    if (changedField.startsWith(prefix) || field.startsWith(`${changedField}.`)) {
      return true;
    }
  }

  return false;
}

function classifyDeltaValue(value) {
  if (!Array.isArray(value)) {
    return null;
  }

  if (value.length === 1) {
    return "A";
  }

  if (value.length === 2) {
    return "M";
  }

  if (value.length === 3 && value[1] === 0 && value[2] === 0) {
    return "D";
  }

  return "M";
}

function collectClassifiedFieldDiffs(delta, path = "", out = []) {
  if (!delta || typeof delta !== "object") {
    return out;
  }

  for (const [key, value] of Object.entries(delta)) {
    if (key === "_t") {
      continue;
    }

    const nextPath = path ? `${path}.${key}` : key;

    if (Array.isArray(value)) {
      const kind = classifyDeltaValue(value);
      if (kind) {
        out.push({ kind, field: nextPath });
      }
      continue;
    }

    collectClassifiedFieldDiffs(value, nextPath, out);
  }

  return out;
}

function buildFieldDiffList(delta, unexpectedFields) {
  const diffs = collectClassifiedFieldDiffs(delta ?? {});
  const fields = new Set(diffs.map((entry) => entry.field));

  for (const field of unexpectedFields) {
    if (!fields.has(field)) {
      diffs.push({ kind: "A", field });
      fields.add(field);
    }
  }

  const kindOrder = { A: 0, M: 1, D: 2 };
  return diffs.sort((left, right) => {
    const kindDiff = kindOrder[left.kind] - kindOrder[right.kind];
    return kindDiff !== 0 ? kindDiff : left.field.localeCompare(right.field);
  });
}

function formatFieldDiffList(fieldDiffs) {
  if (fieldDiffs.length === 0) {
    return "fields: (none)";
  }

  return fieldDiffs.map(({ kind, field }) => `${kind} ${field}`).join("\n");
}

function findUnexpectedFields(actualFields, expectedFields) {
  const expectedPaths = new Set(expectedFields);
  return actualFields
    .filter((field) => !expectedPaths.has(field))
    .sort();
}

function computeSimilarity(expectedRaw, actualRaw, fieldWeights) {
  const expected = normalizeJsonValue(expectedRaw);
  const actual = normalizeJsonValue(actualRaw);
  const delta = diff(expected, actual) ?? {};
  const expectedFields = flattenExpectedPaths(expected);
  const actualFields = flattenExpectedPaths(actual);
  const changedFields = new Set(flattenDiff(delta));
  const unexpectedFields = findUnexpectedFields(actualFields, expectedFields);
  const mismatchedFields = expectedFields
    .filter((field) => isFieldChanged(field, changedFields))
    .sort();

  let totalWeight = 0;
  let matchedWeight = 0;

  for (const field of expectedFields) {
    const weight = getFieldWeight(field, fieldWeights);
    totalWeight += weight;

    if (!isFieldChanged(field, changedFields)) {
      matchedWeight += weight;
    }
  }

  for (const field of unexpectedFields) {
    totalWeight += getFieldWeight(field, fieldWeights);
  }

  return {
    similarity: totalWeight === 0 ? 1 : matchedWeight / totalWeight,
    matchedWeight,
    totalWeight,
    mismatchedFields,
    unexpectedFields,
    fieldDiffs: buildFieldDiffList(delta, unexpectedFields),
    changedFields: [...changedFields].sort(),
    delta,
  };
}

function parseModelJson(content) {
  const trimmed = content.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  return JSON.parse(candidate);
}

function scoreExtractionOutput(content, expected, fieldWeights) {
  try {
    const parsed = parseModelJson(content);
    const result = computeSimilarity(expected, parsed, fieldWeights);
    return {
      score: result.similarity,
      error: null,
      mismatchedFields: result.mismatchedFields,
      unexpectedFields: result.unexpectedFields,
      fieldDiffs: result.fieldDiffs,
      changedFields: result.changedFields,
      delta: result.delta,
    };
  } catch (error) {
    return {
      score: 0,
      error: error instanceof Error ? error.message : String(error),
      mismatchedFields: [],
      unexpectedFields: [],
      fieldDiffs: [],
      changedFields: [],
      delta: null,
    };
  }
}

function isRecord(value) {
  return typeof value === "object" && value !== null;
}

function parseFieldWeights(raw) {
  if (raw === undefined) {
    return {};
  }
  if (!isRecord(raw)) {
    throw new Error("fieldWeights must be an object when provided");
  }

  const fieldWeights = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== "number" || Number.isNaN(value)) {
      throw new Error(`fieldWeights.${key} must be a number`);
    }
    fieldWeights[key] = value;
  }

  return fieldWeights;
}

function parseConfig(raw) {
  if (!isRecord(raw)) {
    throw new Error("Config root must be a JSON object");
  }
  if (!isRecord(raw.ollama)) {
    throw new Error("Config must include an ollama object");
  }

  const endpoint = raw.ollama.endpoint;
  const model = raw.ollama.model;
  if (typeof endpoint !== "string" || endpoint.length === 0) {
    throw new Error("ollama.endpoint must be a non-empty string");
  }
  if (typeof model !== "string" || model.length === 0) {
    throw new Error("ollama.model must be a non-empty string");
  }
  if (raw.ollama.params !== undefined && !isRecord(raw.ollama.params)) {
    throw new Error("ollama.params must be an object when provided");
  }
  if (!isRecord(raw.ollama.params)) {
    throw new Error("ollama.params is required");
  }
  if (typeof raw.prompt !== "string" || raw.prompt.length === 0) {
    throw new Error("prompt must be a non-empty string");
  }
  if (!Array.isArray(raw.cases) || raw.cases.length === 0) {
    throw new Error("cases must be a non-empty array");
  }

  const cases = raw.cases.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new Error(`cases[${index}] must be an object`);
    }
    if (typeof entry.text !== "string") {
      throw new Error(`cases[${index}].text must be a string`);
    }
    if (!("result" in entry)) {
      throw new Error(`cases[${index}] must include result`);
    }
    if (entry.id !== undefined && typeof entry.id !== "string") {
      throw new Error(`cases[${index}].id must be a string when provided`);
    }
    if (entry.now !== undefined && typeof entry.now !== "string") {
      throw new Error(`cases[${index}].now must be a string when provided`);
    }
    return {
      id: entry.id,
      text: entry.text,
      now: entry.now,
      result: entry.result,
    };
  });

  return {
    ollama: {
      endpoint: endpoint.replace(/\/$/, ""),
      model,
      params: raw.ollama.params,
      think: raw.ollama.think,
      format: raw.ollama.format,
    },
    prompt: raw.prompt,
    fieldWeights: parseFieldWeights(raw.fieldWeights),
    cases,
  };
}

async function resolvePromptPath(prompt, configPath) {
  const configDir = path.dirname(configPath);
  const candidates = [
    path.resolve(configDir, prompt),
    path.resolve(packageRoot, prompt),
    path.resolve(process.cwd(), prompt),
  ];

  for (const candidate of candidates) {
    try {
      await readFile(candidate, "utf8");
      return candidate;
    } catch {
      continue;
    }
  }

  throw new Error(
    `Prompt file not found: ${prompt} (checked config dir, package root, cwd)`,
  );
}

async function resolveConfigPath(configPath) {
  const candidates = [
    path.resolve(configPath),
    path.resolve(packageRoot, configPath),
  ];

  for (const candidate of candidates) {
    try {
      await readFile(candidate, "utf8");
      return candidate;
    } catch {
      continue;
    }
  }

  throw new Error(
    `Config file not found: ${configPath} (checked cwd and chrome package root)`,
  );
}

async function loadConfig(configPath) {
  const absoluteConfigPath = await resolveConfigPath(configPath);
  const raw = JSON.parse(await readFile(absoluteConfigPath, "utf8"));
  const config = parseConfig(raw);
  const promptPath = await resolvePromptPath(config.prompt, absoluteConfigPath);
  const promptTemplate = await readFile(promptPath, "utf8");
  return { ...config, promptTemplate };
}

function buildOllamaOptions(rawParams) {
  const options = { ...rawParams };

  for (const key of NUMERIC_OLLAMA_OPTIONS) {
    if (options[key] !== undefined) {
      options[key] = Number(options[key]);
    }
  }

  return options;
}

function promptFingerprint(prompt) {
  return createHash("sha256").update(prompt).digest("hex").slice(0, 16);
}

function buildOllamaChatRequest(ollama, prompt) {
  const rawParams = { ...ollama.params };
  const think = rawParams.think ?? ollama.think;
  const format = rawParams.format ?? ollama.format;
  delete rawParams.think;
  delete rawParams.format;

  const body = {
    model: ollama.model,
    messages: [{ role: "user", content: prompt }],
    stream: false,
    options: buildOllamaOptions(rawParams),
  };

  if (think !== undefined) {
    body.think = think;
  }

  if (format !== undefined) {
    body.format = format;
  }

  return body;
}

async function generateWithOllama(ollama, prompt) {
  const body = buildOllamaChatRequest(ollama, prompt);

  const response = await fetch(`${ollama.endpoint}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    throw new Error(
      `Ollama request failed (${response.status}): ${await response.text()}`,
    );
  }

  const payload = await response.json();
  if (payload.error) {
    throw new Error(`Ollama error: ${payload.error}`);
  }
  if (typeof payload.message?.content !== "string") {
    throw new Error("Ollama response did not include message.content");
  }

  return payload.message.content;
}

function appendThinkDirective(prompt, think = false) {
  if (think === true) {
    return prompt;
  }

  return prompt.endsWith("/no_think") ? prompt : `${prompt}\n/no_think`;
}

function buildPrompt(template, text, now, think) {
  const prompt = format(template, {
    now: now ?? formatLocalIsoDateTime(),
    text,
  });
  return appendThinkDirective(prompt, think);
}

function caseLabel(id, index) {
  return id ?? `case-${index + 1}`;
}

function usage() {
  console.error(
    "Usage: npm run eval-extraction -s -- fixtures/job-extraction.json [--debug]",
  );
  process.exit(1);
}

function isDebugEnabled() {
  const debugEnv = process.env.DEBUG?.toLowerCase();
  return (
    debugEnv === "1" ||
    debugEnv === "true" ||
    debugEnv === "yes" ||
    process.argv.includes("--debug")
  );
}

function debugLog(enabled, message) {
  if (!enabled) {
    return;
  }

  console.error(message);
}

const debug = isDebugEnabled();
const configPath = process.argv.slice(2).find((arg) => arg !== "--debug");
if (!configPath) {
  usage();
}

const config = await loadConfig(configPath);
const scores = [];

for (const [index, testCase] of config.cases.entries()) {
  const label = caseLabel(testCase.id, index);
  const prompt = buildPrompt(
    config.promptTemplate,
    testCase.text,
    testCase.now,
    config.ollama.think,
  );

  debugLog(
    debug,
    `prompt fingerprint: ${promptFingerprint(prompt)} (${prompt.length} chars)`,
  );

  let modelOutput;
  try {
    modelOutput = await generateWithOllama(config.ollama, prompt);
  } catch (error) {
    console.log(
      `${label} similarity: 0.000 (ollama error: ${
        error instanceof Error ? error.message : String(error)
      })`,
    );
    scores.push(0);
    continue;
  }

  debugLog(debug, `llm output:\n${modelOutput}`);

  const result = scoreExtractionOutput(
    modelOutput,
    testCase.result,
    config.fieldWeights,
  );
  scores.push(result.score);

  if (debug && !result.error) {
    debugLog(debug, formatFieldDiffList(result.fieldDiffs));
  }

  if (result.error) {
    console.log(`${label} similarity: 0.000 (invalid JSON: ${result.error})`);
    continue;
  }

  console.log(`${label} similarity: ${result.score.toFixed(3)}`);
}

const average =
  scores.length === 0
    ? 0
    : scores.reduce((sum, score) => sum + score, 0) / scores.length;

console.log(`average similarity: ${average.toFixed(3)}`);
