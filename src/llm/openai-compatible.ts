import OpenAI from "openai";
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";
import { safeParseArgs, type ChatMessage, type ChatRequest, type LlmProvider, type StreamEvent } from "./types.js";

/**
 * Works for any OpenAI-compatible Chat Completions API: DeepSeek (default), OpenAI,
 * or anything else you point baseURL at.
 */
export class OpenAICompatibleProvider implements LlmProvider {
  private client: OpenAI;

  constructor(
    readonly name: string,
    opts: { apiKey: string; baseURL?: string | undefined },
    readonly model: string,
    private maxTokens: number,
    private temperature: number,
  ) {
    this.client = new OpenAI({ apiKey: opts.apiKey, ...(opts.baseURL ? { baseURL: opts.baseURL } : {}) });
  }

  async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
    const tools: ChatCompletionTool[] = req.tools.map((t) => ({
      type: "function",
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }));

    const stream = await this.client.chat.completions.create(
      {
        model: this.model,
        max_tokens: this.maxTokens,
        temperature: this.temperature,
        messages: [{ role: "system", content: req.system }, ...toOpenAIMessages(req.messages)],
        ...(tools.length ? { tools } : {}),
        stream: true,
      },
      { signal: req.signal },
    );

    const pending = new Map<number, { id: string; name: string; args: string }>();

    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta;
      if (!delta) continue;
      if (delta.content) yield { type: "text", text: delta.content };
      for (const tc of delta.tool_calls ?? []) {
        const p = pending.get(tc.index) ?? { id: "", name: "", args: "" };
        if (tc.id) p.id = tc.id;
        if (tc.function?.name) p.name += tc.function.name;
        if (tc.function?.arguments) p.args += tc.function.arguments;
        pending.set(tc.index, p);
      }
    }

    for (const [index, p] of [...pending.entries()].sort(([a], [b]) => a - b)) {
      yield { type: "tool_call", call: { id: p.id || `call_${index}`, name: p.name, args: safeParseArgs(p.args) } };
    }
    yield { type: "done" };
  }
}

function toOpenAIMessages(messages: ChatMessage[]): ChatCompletionMessageParam[] {
  return messages.map((m): ChatCompletionMessageParam => {
    if (m.role === "user") return { role: "user", content: m.content };
    if (m.role === "tool") return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
    return {
      role: "assistant",
      content: m.content || null,
      ...(m.toolCalls?.length
        ? {
            tool_calls: m.toolCalls.map((c) => ({
              id: c.id,
              type: "function" as const,
              function: { name: c.name, arguments: JSON.stringify(c.args) },
            })),
          }
        : {}),
    };
  });
}
