import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

function sortJsonKeys(value) {
  if (Array.isArray(value)) {
    return value.map(sortJsonKeys);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortJsonKeys(value[key])]),
    );
  }
  return value;
}

function normalizeJson(value) {
  return JSON.stringify(sortJsonKeys(value));
}

function jaroWinkler(s1, s2) {
  if (s1 === s2) {
    return 1;
  }

  const len1 = s1.length;
  const len2 = s2.length;
  if (len1 === 0 || len2 === 0) {
    return 0;
  }

  const matchDistance = Math.max(0, Math.floor(Math.max(len1, len2) / 2) - 1);
  const s1Matches = new Array(len1).fill(false);
  const s2Matches = new Array(len2).fill(false);

  let matches = 0;
  for (let i = 0; i < len1; i++) {
    const start = Math.max(0, i - matchDistance);
    const end = Math.min(i + matchDistance + 1, len2);
    for (let j = start; j < end; j++) {
      if (s2Matches[j] || s1[i] !== s2[j]) {
        continue;
      }
      s1Matches[i] = true;
      s2Matches[j] = true;
      matches += 1;
      break;
    }
  }

  if (matches === 0) {
    return 0;
  }

  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < len1; i++) {
    if (!s1Matches[i]) {
      continue;
    }
    while (!s2Matches[k]) {
      k += 1;
    }
    if (s1[i] !== s2[k]) {
      transpositions += 1;
    }
    k += 1;
  }

  const m = matches;
  const jaro =
    (m / len1 + m / len2 + (m - transpositions / 2) / m) / 3;

  let prefix = 0;
  for (let i = 0; i < Math.min(4, len1, len2); i++) {
    if (s1[i] !== s2[i]) {
      break;
    }
    prefix += 1;
  }

  return jaro + prefix * 0.1 * (1 - jaro);
}

function parseModelJson(content) {
  const trimmed = content.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  return JSON.parse(candidate);
}

function scoreExtractionOutput(content, expected) {
  try {
    const parsed = parseModelJson(content);
    const score = jaroWinkler(normalizeJson(parsed), normalizeJson(expected));
    return { score, error: null };
  } catch (error) {
    return {
      score: 0,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function isRecord(value) {
  return typeof value === "object" && value !== null;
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

function debugLog(enabled, label, message) {
  if (!enabled) {
    return;
  }

  console.error(`${label} ${message}`);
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

  if (debug) {
    debugLog(
      true,
      label,
      `prompt fingerprint: ${promptFingerprint(prompt)} (${prompt.length} chars)`,
    );
  }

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

  debugLog(debug, label, `llm output:\n${modelOutput}`);

  const result = scoreExtractionOutput(modelOutput, testCase.result);
  scores.push(result.score);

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
