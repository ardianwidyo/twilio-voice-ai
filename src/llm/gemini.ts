import { GoogleGenAI, type Content, type FunctionDeclaration } from "@google/genai";
import type { ChatMessage, ChatRequest, LlmProvider, StreamEvent } from "./types.js";

export class GeminiProvider implements LlmProvider {
  readonly name = "gemini";
  private client: GoogleGenAI;

  constructor(
    apiKey: string,
    readonly model: string,
    private maxTokens: number,
    private temperature: number,
  ) {
    this.client = new GoogleGenAI({ apiKey });
  }

  async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
    const functionDeclarations: FunctionDeclaration[] = req.tools.map((t) => ({
      name: t.name,
      description: t.description,
      parametersJsonSchema: t.parameters,
    }));

    const stream = await this.client.models.generateContentStream({
      model: this.model,
      contents: toGeminiContents(req.messages),
      config: {
        systemInstruction: req.system,
        maxOutputTokens: this.maxTokens,
        temperature: this.temperature,
        abortSignal: req.signal,
        ...(functionDeclarations.length ? { tools: [{ functionDeclarations }] } : {}),
      },
    });

    let n = 0;
    for await (const chunk of stream) {
      for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
        if (part.thought) continue;
        if (part.text) yield { type: "text", text: part.text };
        if (part.functionCall?.name) {
          yield {
            type: "tool_call",
            call: {
              id: part.functionCall.id ?? `gemini_call_${n++}`,
              name: part.functionCall.name,
              args: part.functionCall.args ?? {},
              ...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {}),
            },
          };
        }
      }
    }
    yield { type: "done" };
  }
}

function toGeminiContents(messages: ChatMessage[]): Content[] {
  const out: Content[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      out.push({ role: "user", parts: [{ text: m.content }] });
    } else if (m.role === "assistant") {
      const parts: NonNullable<Content["parts"]> = [];
      if (m.content) parts.push({ text: m.content });
      for (const c of m.toolCalls ?? []) {
        parts.push({
          functionCall: { id: c.id, name: c.name, args: c.args },
          ...(c.thoughtSignature ? { thoughtSignature: c.thoughtSignature } : {}),
        });
      }
      if (parts.length) out.push({ role: "model", parts });
    } else {
      const part = { functionResponse: { id: m.toolCallId, name: m.name, response: { result: m.content } } };
      const last = out.at(-1);
      if (last?.role === "user" && last.parts?.every((p) => p.functionResponse)) last.parts.push(part);
      else out.push({ role: "user", parts: [part] });
    }
  }
  return out;
}
