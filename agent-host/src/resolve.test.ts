import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openConfig, type ChronoConfig } from "./config.ts";
import { buildModels, makeLiveStreamFn, queryModelCaps, parseExtraBody, resolveModelRef } from "./resolve.ts";
import type { LlmModel } from "./config-types.ts";

// ── model caps: name-wide fallback ────────────────────────────────

test("caps are found by model name even when the provider id is unknown", () => {
  // "opkg-lite" is a custom (proxy) provider id; "deepseek-v4-flash" is a
  // known builtin model. Capability lookup must not be blocked by the slot.
  const caps = queryModelCaps("opkg-lite", "deepseek-v4-flash");
  expect(caps).not.toBeNull();
  expect(caps!.name).toBeTruthy();
  expect(caps!.contextWindow).toBeGreaterThan(0);
  expect(caps!.maxTokens).toBeGreaterThan(0);
});

test("exact provider+model lookup still wins", () => {
  const exact = queryModelCaps("deepseek", "deepseek-v4-pro");
  expect(exact).not.toBeNull();
  expect(exact!.provider).toBe("deepseek");
});

test("unknown model names return null", () => {
  expect(queryModelCaps("opkg-lite", "definitely-not-a-real-model-xyz")).toBeNull();
  expect(queryModelCaps("nope", "nope")).toBeNull();
});

test("allowlisted model removed from the catalog keeps a provider fallback", () => {
  const { config, cleanup } = makeConfig();
  try {
    configDbInsert(config, "deepseek", null, "sk-test", ["deepseek-v4-flash"]);
    const models = buildModels(config);
    expect(models).not.toBeNull();
    const resolved = resolveModelRef(
      config,
      models!,
      "deepseek/deepseek-v4-flash",
    );
    expect(resolved.model.provider).toBe("deepseek");
    expect(resolved.model.id).toBe("deepseek-v4-flash");
    expect(resolved.model.contextWindow).toBe(128000);
    expect(resolved.model.maxTokens).toBe(8192);
  } finally {
    cleanup();
  }
});

test("parseExtraBody parses valid JSON and rejects invalid input", () => {
  const withBody = { extra_body_json: '{"reasoning":{"effort":"high"}}' } as never;
  expect(parseExtraBody(withBody as never)).toEqual({ reasoning: { effort: "high" } });
  const empty = { extra_body_json: null } as never;
  expect(parseExtraBody(empty as never)).toBeUndefined();
  const invalid = { extra_body_json: "not json" } as never;
  expect(parseExtraBody(invalid as never)).toBeUndefined();
  const array = { extra_body_json: "[1,2]" } as never;
  expect(parseExtraBody(array as never)).toBeUndefined();
});

// ── buildModels: custom provider registration ─────────────────────

function makeConfig(): { config: ChronoConfig; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "chrono-resolve-"));
  const dbPath = join(dir, "test.db");
  const db = new Database(dbPath);
  db.run(`
    CREATE TABLE llm_providers (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, base_url TEXT,
      json_ext TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT ''
    )
  `);
  db.run(`
    CREATE TABLE llm_credentials (
      provider_id TEXT PRIMARY KEY, auth_kind TEXT NOT NULL, secret_ref TEXT NOT NULL,
      json_ext TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL DEFAULT ''
    )
  `);
  db.run(`
    CREATE TABLE llm_models (
      provider_id TEXT NOT NULL, model_id TEXT NOT NULL,
      temperature REAL, max_tokens INTEGER, top_p REAL, thinking_level TEXT,
      extra_body_json TEXT, json_ext TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (provider_id, model_id)
    )
  `);
  db.close();
  const config = openConfig(dbPath);
  return {
    config,
    cleanup: () => {
      config.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("custom provider is registered with capabilities inherited by name", () => {
  const { config, cleanup } = makeConfig();
  try {
    configDbInsert(config, "opkg-lite", "https://proxy.example/v1", "sk-test", [
      "deepseek-v4-flash",
      "deepseek-v4-pro",
    ]);
    const models = buildModels(config);
    expect(models).not.toBeNull();
    for (const modelId of ["deepseek-v4-flash", "deepseek-v4-pro"]) {
      const m = models!.getModel("opkg-lite", modelId);
      expect(m, `model ${modelId} should be registered`).toBeDefined();
      expect(m!.provider).toBe("opkg-lite");
      expect(m!.contextWindow).toBeGreaterThan(0);
      // Connection fields are this provider's own — never cloned from the
      // builtin twin (which would point at the original vendor endpoint).
      expect(m!.baseUrl).toBe("https://proxy.example/v1");
      expect(m!.baseUrl).not.toContain("deepseek.com");
    }
  } finally {
    cleanup();
  }
});

test("unknown model names still register with fallback capabilities", () => {
  const { config, cleanup } = makeConfig();
  try {
    configDbInsert(config, "mystery", "https://proxy.example/v1", "sk-test", ["no-such-model-xyz"]);
    const models = buildModels(config);
    expect(models).not.toBeNull();
    const m = models!.getModel("mystery", "no-such-model-xyz");
    expect(m).toBeDefined();
    expect(m!.provider).toBe("mystery");
    expect(m!.reasoning).toBe(false);
    expect(m!.contextWindow).toBe(128000);
    expect(m!.baseUrl).toBe("https://proxy.example/v1");
  } finally {
    cleanup();
  }
});

test("custom provider with an unsupported kind is not registered", () => {
  const { config, cleanup } = makeConfig();
  try {
    configDbInsert(config, "legacy", "https://proxy.example/v1", "sk-test", ["deepseek-v4-flash"]);
    // Simulate a pre-split kind value: it must be rejected, not defaulted.
    const db = (config as unknown as { db: Database }).db;
    db.run("UPDATE llm_providers SET kind='openai' WHERE id='legacy'");
    const models = buildModels(config);
    expect(models).not.toBeNull();
    expect(models!.getProvider("legacy")).toBeUndefined();
  } finally {
    cleanup();
  }
});

// Insert rows via the public config API (queries match production schema).
function configDbInsert(
  config: ChronoConfig,
  providerId: string,
  baseUrl: string | null,
  key: string,
  modelIds: string[],
): void {
  // ConfigStore is read-only by design; write through bun:sqlite directly.
  const db = (config as unknown as { db: Database }).db;
  db.run(
    "INSERT INTO llm_providers (id, kind, base_url) VALUES (?, 'openai-completions', ?)",
    [providerId, baseUrl],
  );
  db.run(
    "INSERT INTO llm_credentials (provider_id, auth_kind, secret_ref) VALUES (?, 'api_key', ?)",
    [providerId, key],
  );
  for (const modelId of modelIds) {
    db.run("INSERT INTO llm_models (provider_id, model_id) VALUES (?, ?)", [
      providerId,
      modelId,
    ]);
  }
}

// ── live stream function: registry is read per request ────────────

test("stream fn follows a config reload and applies per-bot overrides", () => {
  const seen: { registry: string; options: Record<string, unknown> }[] = [];
  const fake = (registry: string) =>
    ({
      streamSimple: (_model: unknown, _ctx: unknown, options: Record<string, unknown>) => {
        seen.push({ registry, options });
        return { result: async () => ({}) } as never;
      },
    }) as never;

  let current = fake("startup");
  let overrides: LlmModel | null = null;
  const streamFn = makeLiveStreamFn(() => current, () => overrides, 2);
  const model = { id: "m", provider: "ollama" } as never;

  void streamFn(model, {} as never, undefined);
  expect(seen[0]!.registry).toBe("startup");

  // Provider added after startup: the same stream fn must use the new registry.
  current = fake("reloaded");
  overrides = {
    provider_id: "ollama",
    model_id: "m",
    temperature: 0.5,
    max_tokens: 64,
    top_p: null,
    thinking_level: null,
    extra_body_json: '{"reasoning":{"effort":"low"}}',
  } as LlmModel;
  const options: Record<string, unknown> = {};
  void streamFn(model, {} as never, options);

  expect(seen[1]!.registry).toBe("reloaded");
  expect(seen[1]!.options.temperature).toBe(0.5);
  expect(seen[1]!.options.maxTokens).toBe(64);
  expect(seen[1]!.options.maxRetries).toBe(2);
  expect(typeof seen[1]!.options.onPayload).toBe("function");
  expect((seen[1]!.options.onPayload as (p: unknown) => unknown)({ a: 1 })).toEqual({
    a: 1,
    reasoning: { effort: "low" },
  });
});

test("stream fn refuses to run without providers", () => {
  const streamFn = makeLiveStreamFn(() => null, () => null, 2);
  expect(() => streamFn({ id: "m", provider: "x" } as never, {} as never, undefined)).toThrow(
    "no LLM providers configured",
  );
});
