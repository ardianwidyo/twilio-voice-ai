import { describe, expect, it } from "vitest";
import { SKIP_THOUGHT_SIGNATURE, toGeminiContents } from "../src/llm/gemini.js";
import type { ChatMessage } from "../src/llm/types.js";

function callParts(messages: ChatMessage[]) {
  return toGeminiContents(messages)
    .flatMap((c) => c.parts ?? [])
    .filter((p) => p.functionCall);
}

describe("toGeminiContents", () => {
  it("marks a tool call from another vendor so Gemini 3 does not reject it", () => {
    // Live check, 22 Dec 2026: without a signature Gemini answers 400 "Function call is missing a thought_signature".
    const parts = callParts([
      { role: "user", content: "Flat tire, ZIP 94107." },
      { role: "assistant", content: "", toolCalls: [{ id: "toolu_01", name: "check_nearest_tow_unit", args: { zipCode: "94107" } }] },
      { role: "tool", toolCallId: "toolu_01", name: "check_nearest_tow_unit", content: "unit 14" },
    ]);
    expect(parts[0]?.thoughtSignature).toBe(SKIP_THOUGHT_SIGNATURE);
  });

  it("keeps Gemini's own signature", () => {
    const parts = callParts([
      { role: "user", content: "hi" },
      { role: "assistant", content: "", toolCalls: [{ id: "g1", name: "get_dispatch_status", args: {}, thoughtSignature: "real-sig" }] },
      { role: "tool", toolCallId: "g1", name: "get_dispatch_status", content: "none" },
    ]);
    expect(parts[0]?.thoughtSignature).toBe("real-sig");
  });

  it("only signs the first of several calls in one turn, as Gemini itself does", () => {
    const parts = callParts([
      { role: "user", content: "hi" },
      {
        role: "assistant",
        content: "",
        toolCalls: [
          { id: "a", name: "get_dispatch_status", args: {} },
          { id: "b", name: "check_nearest_tow_unit", args: {} },
        ],
      },
    ]);
    expect(parts.map((p) => p.thoughtSignature)).toEqual([SKIP_THOUGHT_SIGNATURE, undefined]);
  });
});
