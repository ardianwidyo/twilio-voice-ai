/**
 * Provider-neutral chat types. Each LLM adapter converts these to its own wire format,
 * so the call/session logic never depends on a specific vendor SDK.
 */

export interface ToolCall {
  id: string;
  name: string;
  /** Parsed JSON arguments. */
  args: Record<string, unknown>;
  /** Optional opaque provider token (e.g. Gemini 3+ thoughtSignature) echoed back on tool turns. */
  thoughtSignature?: string;
}

export type ChatMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; name: string; content: string };

export interface ToolDefinition {
  name: string;
  description: string;
  /** JSON Schema (type: "object") describing the arguments. */
  parameters: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export type StreamEvent =
  | { type: "text"; text: string }
  | { type: "tool_call"; call: ToolCall }
  | { type: "done" };

export interface ChatRequest {
  system: string;
  messages: ChatMessage[];
  tools: ToolDefinition[];
  signal: AbortSignal;
}

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  /**
   * Stream one assistant turn. Yields text deltas as soon as they arrive and
   * complete tool calls once their arguments are fully received.
   */
  stream(req: ChatRequest): AsyncIterable<StreamEvent>;
}

export function safeParseArgs(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v: unknown = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
