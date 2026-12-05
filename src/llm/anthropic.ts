import Anthropic from "@anthropic-ai/sdk";
import type { ContentBlockParam, MessageParam, Tool } from "@anthropic-ai/sdk/resources/messages";
import { safeParseArgs, type ChatMessage, type ChatRequest, type LlmProvider, type StreamEvent } from "./types.js";

export class AnthropicProvider implements LlmProvider {
  readonly name = "anthropic";
  private client: Anthropic;

  constructor(
    apiKey: string,
    readonly model: string,
    private maxTokens: number,
  ) {
    this.client = new Anthropic({ apiKey });
  }

  async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
    const tools: Tool[] = req.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters,
    }));

    const stream = await this.client.messages.create(
      {
        model: this.model,
        max_tokens: this.maxTokens,
        system: req.system,
        messages: toAnthropicMessages(req.messages),
        ...(tools.length ? { tools } : {}),
        stream: true,
      },
      { signal: req.signal },
    );

    // Tool-use blocks stream their JSON arguments in pieces; collect them per block index.
    const pending = new Map<number, { id: string; name: string; json: string }>();

    for await (const event of stream) {
      if (event.type === "content_block_start" && event.content_block.type === "tool_use") {
        pending.set(event.index, { id: event.content_block.id, name: event.content_block.name, json: "" });
      } else if (event.type === "content_block_delta") {
        if (event.delta.type === "text_delta") {
          yield { type: "text", text: event.delta.text };
        } else if (event.delta.type === "input_json_delta") {
          const p = pending.get(event.index);
          if (p) p.json += event.delta.partial_json;
        }
      } else if (event.type === "content_block_stop") {
        const p = pending.get(event.index);
        if (p) {
          pending.delete(event.index);
          yield { type: "tool_call", call: { id: p.id, name: p.name, args: safeParseArgs(p.json) } };
        }
      }
    }
    yield { type: "done" };
  }
}

function toAnthropicMessages(messages: ChatMessage[]): MessageParam[] {
  const out: MessageParam[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      out.push({ role: "user", content: m.content });
    } else if (m.role === "assistant") {
      const content: ContentBlockParam[] = [];
      if (m.content) content.push({ type: "text", text: m.content });
      for (const c of m.toolCalls ?? []) content.push({ type: "tool_use", id: c.id, name: c.name, input: c.args });
      if (content.length) out.push({ role: "assistant", content });
    } else {
      const block = { type: "tool_result" as const, tool_use_id: m.toolCallId, content: m.content };
      // Consecutive tool results must share one user message.
      const last = out.at(-1);
      if (last?.role === "user" && Array.isArray(last.content) && last.content.every((b) => b.type === "tool_result")) {
        last.content.push(block);
      } else {
        out.push({ role: "user", content: [block] });
      }
    }
  }
  return out;
}
