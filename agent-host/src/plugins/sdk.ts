import { Type } from "@earendil-works/pi-ai";
import type {
  ChronoPluginApi,
  ChronoNativeToolDefinition,
  ChronoNativeCommandDefinition,
  ChronoNativeHookDefinition,
} from "./types.ts";

export function createPluginApi(
  registerTool: (definition: ChronoNativeToolDefinition) => void,
  registerCommand: (definition: ChronoNativeCommandDefinition) => void,
  registerHook: (definition: ChronoNativeHookDefinition) => void = () => undefined,
): ChronoPluginApi {
  return { Type, registerTool, registerCommand, registerHook };
}
