import type { AgentToolResult, AgentToolUpdateCallback } from "@earendil-works/pi-agent-core";
import type { TSchema } from "typebox";

export type NativeExecutionMode = "parallel" | "sequential";

export type ChronoPlatform = {
  send(input: { text: string; chatId?: string }, signal?: AbortSignal): Promise<AgentToolResult<unknown>>;
  invoke(
    toolName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown> | undefined>;
};

export type ChronoHookInboundEvent = {
  eventId: string;
  platform: string;
  chat: { id: string; kind: string; title?: string };
  sender: { id: string; name: string };
  message: {
    id: string;
    text: string;
    replyTo?: string;
    attachments: Array<{ id: string; mime: string; name?: string; localPath?: string }>;
  };
  addressed: boolean;
  receivedAt: string;
};

export type ChronoHookBeforePromptInput = {
  botId: string;
  modelRef: string;
  personaId?: string;
  systemPrompt: string;
  inboundText: string;
  event: ChronoHookInboundEvent;
};

export type ChronoHookBeforePromptResult = {
  inboundText?: string;
  systemPrompt?: string;
  suppressToolNames?: string[];
};

export type ChronoHookAfterResponseInput = {
  botId: string;
  modelRef: string;
  personaId?: string;
  assistantText: string;
  thinkingText?: string;
  usedTool: boolean;
  event: ChronoHookInboundEvent;
};

export type ChronoHookAfterResponseResult = {
  handled: boolean;
};

export type ChronoNativeHookDefinition = {
  name: string;
  label: string;
  description: string;
  beforePrompt?(
    input: ChronoHookBeforePromptInput,
    context: ChronoPluginContext,
  ): Promise<ChronoHookBeforePromptResult | void> | ChronoHookBeforePromptResult | void;
  afterResponse?(
    input: ChronoHookAfterResponseInput,
    context: ChronoPluginContext,
  ): Promise<ChronoHookAfterResponseResult | void> | ChronoHookAfterResponseResult | void;
};

export type ChronoSandbox = {
  exec(
    input: { cmd: string; cwd?: string; timeoutMs?: number },
    signal?: AbortSignal,
  ): Promise<AgentToolResult<unknown>>;
  sendFile(
    input: { path: string; caption?: string },
    signal?: AbortSignal,
  ): Promise<AgentToolResult<unknown>>;
  viewImage(
    input: { path: string },
    signal?: AbortSignal,
  ): Promise<AgentToolResult<unknown>>;
};

export type ChronoPluginContext = {
  pluginId: string;
  sessionKey: string;
  platform: ChronoPlatform;
  sandbox: ChronoSandbox;
  config: Record<string, unknown>;
};

export type ChronoNativeCommandDefinition = {
  name: string;
  label: string;
  description: string;
  execute(commandId: string, args: string, context: ChronoPluginContext): Promise<void>;
};

export type ChronoNativeToolDefinition = {
  name: string;
  label: string;
  description: string;
  parameters: TSchema;
  executionMode?: NativeExecutionMode;
  execute(toolCallId: string, params: unknown, signal: AbortSignal | undefined, onUpdate: AgentToolUpdateCallback, context: ChronoPluginContext): Promise<AgentToolResult<unknown>>;
};

export type ChronoPluginApi = {
  Type: typeof import("@earendil-works/pi-ai").Type;
  registerTool(definition: ChronoNativeToolDefinition): void;
  registerCommand(definition: ChronoNativeCommandDefinition): void;
  registerHook(definition: ChronoNativeHookDefinition): void;
};

export type NativePluginRegistration = (api: ChronoPluginApi) => void | Promise<void>;

export type NativePluginConfigField = {
  key: string;
  label: string;
  type: "string" | "boolean";
  default: string | boolean;
  description?: string;
};

export type NativePluginEntryMeta = { name: string; label: string; description: string };

export type NativePluginManifest = {
  id: string;
  name: string;
  version: string;
  chronoApi: "1";
  description: string;
  entryTools: string[];
  entryCommands: string[];
  entryHooks: string[];
  toolMeta: NativePluginEntryMeta[];
  commandMeta: NativePluginEntryMeta[];
  hookMeta: NativePluginEntryMeta[];
  configSchema: NativePluginConfigField[];
  rootPath: string;
  manifestPath: string;
};

export type PluginStatus = "ready" | "disabled" | "duplicate_id" | "invalid_manifest" | "load_error";

export type NativePluginToolView = {
  name: string;
  label: string;
  description: string;
  enabled: boolean;
};

export type NativePluginCommandView = {
  name: string;
  label: string;
  description: string;
  enabled: boolean;
};

export type NativePluginHookView = {
  name: string;
  label: string;
  description: string;
  enabled: boolean;
};

export type NativePluginPolicyView = {
  enabled: boolean;
  config: Record<string, string | boolean>;
  tools: Record<string, { persona_blacklist: string[] }>;
};

export type NativePluginView = {
  id: string;
  name: string;
  version: string;
  description: string;
  configSchema: NativePluginConfigField[];
  tools: NativePluginToolView[];
  commands: NativePluginCommandView[];
  hooks?: NativePluginHookView[];
  policy: NativePluginPolicyView;
  status: PluginStatus;
  error?: string;
};

export type NativePluginRecord = NativePluginView & {
  manifest?: NativePluginManifest;
  toolDefinitions: ChronoNativeToolDefinition[];
  commandDefinitions: ChronoNativeCommandDefinition[];
  hookDefinitions: ChronoNativeHookDefinition[];
};
