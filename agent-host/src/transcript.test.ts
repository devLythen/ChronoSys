import { test, expect } from "bun:test";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { conversationMessages, findProtocolMarker, trimFailedTurnTail, withSystemPrompt } from "./transcript.ts";

test("withSystemPrompt replaces the leading prompt and keeps history", () => {
  const messages: AgentMessage[] = [
    { role: "system", content: "old prompt", timestamp: 0 },
    { role: "user", content: "hello", timestamp: 1 },
  ];

  const transcript = withSystemPrompt(messages, "new prompt", []);

  expect(transcript[0]).toMatchObject({
    role: "system",
    content: "new prompt",
  });
  expect(transcript.slice(1)).toEqual([messages[1]!]);
});

test("conversationMessages removes every system message", () => {
  const messages: AgentMessage[] = [
    { role: "system", content: "a", timestamp: 0 },
    { role: "user", content: "hello", timestamp: 1 },
    { role: "system", content: "b", timestamp: 2 },
  ];

  expect(conversationMessages(messages)).toEqual([messages[1]!]);
});

test("conversationMessages strips inline image blocks", () => {
  const message: AgentMessage = {
    role: "user",
    content: [
      { type: "text", text: "看这张图" },
      { type: "image", data: "aGVsbG8=", mimeType: "image/png" },
    ],
    timestamp: 1,
  };

  expect(conversationMessages([message])[0]!.content).toEqual([
    { type: "text", text: "看这张图" },
  ]);
});

test("conversationMessages replaces an image-only tool result with a placeholder", () => {
  const message: AgentMessage = {
    role: "toolResult",
    toolCallId: "call-1",
    toolName: "sandbox_view_image",
    content: [{ type: "image", data: "aGVsbG8=", mimeType: "image/png" }],
    isError: false,
    timestamp: 1,
  };

  expect(conversationMessages([message])[0]!.content).toEqual([
    { type: "text", text: "[image omitted; use sandbox_view_image]" },
  ]);
});

test("detects provider control markers in text", () => {
  expect(findProtocolMarker("hello <|DSML|tool_calls>")).toBe("<|DSML|");
  expect(findProtocolMarker("reasoning </think>")).toBe("</think>");
  expect(findProtocolMarker("normal text")).toBeNull();
});

test("failed turn tail is dropped and reported", () => {
  const before = 2;
  const messages: AgentMessage[] = [
    { role: "user", content: "hi", timestamp: 0 },
    { role: "assistant", content: "hello", timestamp: 1 },
    {
      role: "assistant",
      content: [],
      stopReason: "error",
      errorMessage: "Unknown provider: ollama",
      timestamp: 2,
    } as AgentMessage,
  ];
  const trimmed = trimFailedTurnTail(messages, before);
  expect(trimmed).not.toBeNull();
  expect(trimmed!.messages).toHaveLength(before);
  expect(trimmed!.error).toBe("Unknown provider: ollama");

  expect(trimFailedTurnTail(messages.slice(0, 2), before)).toBeNull();
  expect(
    trimFailedTurnTail(
      [
        ...messages.slice(0, 2),
        { role: "assistant", content: "ok", stopReason: "stop", timestamp: 3 } as AgentMessage,
      ],
      before,
    ),
  ).toBeNull();
});
