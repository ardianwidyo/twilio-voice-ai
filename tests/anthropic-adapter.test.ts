import { describe, expect, it } from "vitest";
import { toAnthropicMessages } from "../src/llm/anthropic.js";
import type { ChatMessage } from "../src/llm/types.js";

/** A history Gemini wrote: its fallback ids restart at gemini_call_0 on every turn. */
const GEMINI_HISTORY: ChatMessage[] = [
  { role: "user", content: "Flat tire, ZIP 94107." },
  { role: "assistant", content: "", toolCalls: [{ id: "gemini_call_0", name: "check_nearest_tow_unit", args: { zipCode: "94107" } }] },
  { role: "tool", toolCallId: "gemini_call_0", name: "check_nearest_tow_unit", content: "unit 14" },
  { role: "assistant", content: "Unit 14 is twenty minutes away. Send it?" },
  { role: "user", content: "Yes." },
  { role: "assistant", content: "", toolCalls: [{ id: "gemini_call_0", name: "create_dispatch_ticket", args: {} }] },
  { role: "tool", toolCallId: "gemini_call_0", name: "create_dispatch_ticket", content: "DL-1001" },
];

interface Block {
  type: string;
  id?: string;
  tool_use_id?: string;
}

function blocks(messages: ReturnType<typeof toAnthropicMessages>): Block[] {
  return messages.flatMap((m) => (Array.isArray(m.content) ? (m.content as Block[]) : []));
}

describe("toAnthropicMessages", () => {
  it("gives every tool call a unique id when another vendor reused one", () => {
    const ids = blocks(toAnthropicMessages(GEMINI_HISTORY))
      .filter((b) => b.type === "tool_use")
      .map((b) => b.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) expect(id).toMatch(/^[a-zA-Z0-9_-]+$/);
  });

  it("points each tool result at its own tool call after renaming", () => {
    const all = blocks(toAnthropicMessages(GEMINI_HISTORY));
    const uses = all.filter((b) => b.type === "tool_use").map((b) => b.id);
    const results = all.filter((b) => b.type === "tool_result").map((b) => b.tool_use_id);
    expect(results).toEqual(uses);
  });

  it("replaces characters Anthropic does not accept in an id", () => {
    const history: ChatMessage[] = [
      { role: "user", content: "hi" },
      { role: "assistant", content: "", toolCalls: [{ id: "call.1/x", name: "get_dispatch_status", args: {} }] },
      { role: "tool", toolCallId: "call.1/x", name: "get_dispatch_status", content: "none" },
    ];
    const all = blocks(toAnthropicMessages(history));
    const use = all.find((b) => b.type === "tool_use");
    const result = all.find((b) => b.type === "tool_result");
    expect(use?.id).toMatch(/^[a-zA-Z0-9_-]+$/);
    expect(result?.tool_use_id).toBe(use?.id);
  });
});
