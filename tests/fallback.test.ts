import { describe, expect, it } from "vitest";
import { FallbackProvider, StallError, fallbackReason, isCapacityError } from "../src/llm/fallback.js";
import type { ChatRequest, LlmProvider, StreamEvent } from "../src/llm/types.js";
import { createProvider, parseFallbackModels } from "../src/llm/index.js";
import { ScriptedProvider, testConfig } from "./helpers.js";

class RateLimitError extends Error {
  status = 429;
}

/** Provider that yields `before` events, then throws `error`. */
class FailingProvider implements LlmProvider {
  readonly name = "failing";
  calls = 0;
  constructor(readonly model: string, private error: Error, private before: StreamEvent[] = []) {}
  async *stream(): AsyncIterable<StreamEvent> {
    this.calls++;
    for (const ev of this.before) yield ev;
    throw this.error;
  }
}

function request(signal = new AbortController().signal): ChatRequest {
  return { system: "s", messages: [{ role: "user", content: "hi" }], tools: [], signal };
}

async function collect(provider: LlmProvider, req = request()): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const ev of provider.stream(req)) out.push(ev);
  return out;
}

describe("FallbackProvider", () => {
  it("switches to the next model when the first is rate limited before any output", async () => {
    const primary = new FailingProvider("primary", new RateLimitError("quota"));
    const backup = new ScriptedProvider([[{ type: "text", text: "from backup" }]]);
    const events = await collect(new FallbackProvider([primary, backup]));

    expect(events).toEqual([{ type: "text", text: "from backup" }]);
    expect(primary.calls).toBe(1);
  });

  it("reports each switch through onFallback", async () => {
    const switches: string[] = [];
    const primary = new FailingProvider("primary", new RateLimitError("quota"));
    const backup = new ScriptedProvider([[{ type: "text", text: "ok" }]]);
    await collect(new FallbackProvider([primary, backup], { onFallback: (from, to) => switches.push(`${from}->${to}`) }));
    expect(switches).toEqual(["primary->scripted"]);
  });

  it("tries every model in order and rethrows the last rate-limit error", async () => {
    const a = new FailingProvider("a", new RateLimitError("a"));
    const b = new FailingProvider("b", new RateLimitError("b"));
    await expect(collect(new FallbackProvider([a, b]))).rejects.toThrow("b");
    expect([a.calls, b.calls]).toEqual([1, 1]);
  });

  it("does not fall back on errors that are not rate limits", async () => {
    const primary = new FailingProvider("primary", new Error("bad request"));
    const backup = new ScriptedProvider([[{ type: "text", text: "unused" }]]);
    await expect(collect(new FallbackProvider([primary, backup]))).rejects.toThrow("bad request");
    expect(backup.requests).toHaveLength(0);
  });

  it("does not fall back once output was already streamed to the caller", async () => {
    const primary = new FailingProvider("primary", new RateLimitError("late"), [{ type: "text", text: "half" }]);
    const backup = new ScriptedProvider([[{ type: "text", text: "unused" }]]);
    await expect(collect(new FallbackProvider([primary, backup]))).rejects.toThrow("late");
    expect(backup.requests).toHaveLength(0);
  });

  it("does not fall back when the request was aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const primary = new FailingProvider("primary", new RateLimitError("aborted"));
    const backup = new ScriptedProvider([[{ type: "text", text: "unused" }]]);
    await expect(collect(new FallbackProvider([primary, backup]), request(controller.signal))).rejects.toThrow();
    expect(backup.requests).toHaveLength(0);
  });

  it("reports the primary provider's name and model", () => {
    const provider = new FallbackProvider([new FailingProvider("main-model", new Error("x")), new ScriptedProvider([])]);
    expect([provider.name, provider.model]).toEqual(["failing", "main-model"]);
  });
});

describe("isCapacityError", () => {
  it.each([
    [{ status: 429 }, true],
    [{ code: 429 }, true],
    [new Error('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}'), true],
    [new Error("Rate limit reached for requests"), true],
    [{ status: 503 }, true],
    [new Error("This model is currently experiencing high demand"), true],
    [{ status: 529 }, true],
    [{ status: 404 }, false],
    [new Error("Invalid API key"), false],
    ["429", false],
  ])("%o → %s", (err, expected) => {
    expect(isCapacityError(err)).toBe(expected);
  });
});

describe("createProvider with LLM_FALLBACK_MODELS", () => {
  it("wraps the main model and the listed backups in a FallbackProvider", () => {
    const provider = createProvider(
      testConfig({ LLM_PROVIDER: "gemini", GEMINI_API_KEY: "test-key", LLM_FALLBACK_MODELS: " gemini-3.1-flash-lite, ,gemini-2.5-flash-lite" }),
    );
    expect(provider).toBeInstanceOf(FallbackProvider);
    expect(provider.model).toBe("gemini-3.5-flash-lite");
  });

  it("returns the plain provider when no backups are configured", () => {
    const provider = createProvider(testConfig({ LLM_PROVIDER: "gemini", GEMINI_API_KEY: "test-key" }));
    expect(provider).not.toBeInstanceOf(FallbackProvider);
  });

  it("parses the comma-separated list and drops empty entries", () => {
    const config = testConfig({ LLM_FALLBACK_MODELS: "a, ,b" });
    expect(config.LLM_FALLBACK_MODELS).toEqual(["a", "b"]);
  });
});

describe("cross-vendor backups (provider:model)", () => {
  it("reads a provider prefix and gives bare names the main provider", () => {
    expect(parseFallbackModels(["anthropic:claude-haiku-5-5", "gemini-3.1-flash-lite"], "gemini")).toEqual([
      { provider: "anthropic", model: "claude-haiku-5-5" },
      { provider: "gemini", model: "gemini-3.1-flash-lite" },
    ]);
  });

  it("rejects an unknown provider prefix", () => {
    expect(() => parseFallbackModels(["claude:claude-haiku-5-5"], "gemini")).toThrow(/claude/);
  });

  it("builds a Claude backup behind a Gemini main model", () => {
    const provider = createProvider(
      testConfig({
        LLM_PROVIDER: "gemini",
        GEMINI_API_KEY: "g-key",
        ANTHROPIC_API_KEY: "a-key",
        LLM_FALLBACK_MODELS: "anthropic:claude-haiku-5-5",
      }),
    );
    expect(provider).toBeInstanceOf(FallbackProvider);
    expect(provider.name).toBe("gemini");
  });

  it("fails at startup when the backup's provider has no API key", () => {
    const config = testConfig({ LLM_PROVIDER: "gemini", GEMINI_API_KEY: "g-key", LLM_FALLBACK_MODELS: "anthropic:claude-haiku-5-5" });
    expect(() => createProvider(config)).toThrow(/ANTHROPIC_API_KEY/);
  });
});

describe("FallbackProvider cooldown", () => {
  class FlakyProvider implements LlmProvider {
    readonly name = "flaky";
    calls = 0;
    constructor(readonly model: string, public failing: boolean) {}
    async *stream(): AsyncIterable<StreamEvent> {
      this.calls++;
      if (this.failing) throw new RateLimitError(`${this.model} quota`);
      yield { type: "text", text: this.model };
    }
  }

  function setup() {
    let now = 0;
    const primary = new FlakyProvider("primary", true);
    const backup = new FlakyProvider("backup", false);
    const provider = new FallbackProvider([primary, backup], { cooldownMs: 1000, now: () => now });
    return { primary, backup, provider, advance: (ms: number) => (now += ms) };
  }

  it("skips a rate-limited model on the next requests while it cools down", async () => {
    const { primary, provider } = setup();
    await collect(provider);
    await collect(provider);
    expect(primary.calls).toBe(1);
  });

  it("tries the main model again once the cooldown has passed", async () => {
    const { primary, provider, advance } = setup();
    await collect(provider);
    primary.failing = false;
    advance(1000);
    expect(await collect(provider)).toEqual([{ type: "text", text: "primary" }]);
  });

  it("still tries every model when all of them are cooling down", async () => {
    const { primary, backup, provider } = setup();
    backup.failing = true;
    await expect(collect(provider)).rejects.toThrow("backup quota");
    primary.failing = false;
    expect(await collect(provider)).toEqual([{ type: "text", text: "primary" }]);
  });
});

describe("FallbackProvider stall hedge", () => {
  /** Provider that waits `delayMs` before its first event (or forever) and records whether it was aborted. */
  class SlowProvider implements LlmProvider {
    readonly name = "slow";
    calls = 0;
    aborted = false;
    constructor(readonly model: string, private delayMs = Infinity) {}
    async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
      this.calls++;
      await new Promise<void>((resolve, reject) => {
        const timer = Number.isFinite(this.delayMs) ? setTimeout(resolve, this.delayMs) : undefined;
        req.signal.addEventListener("abort", () => {
          this.aborted = true;
          clearTimeout(timer);
          reject(new Error("aborted"));
        });
      });
      yield { type: "text", text: this.model };
      yield { type: "done" };
    }
  }

  it("switches to the next model when the first sends nothing within the stall limit", async () => {
    const switches: string[] = [];
    const primary = new SlowProvider("primary");
    const backup = new ScriptedProvider([[{ type: "text", text: "from backup" }]]);
    const provider = new FallbackProvider([primary, backup], {
      stallMs: 20,
      onFallback: (from, to) => switches.push(`${from}->${to}`),
    });

    const events = await collect(provider);

    expect(events).toContainEqual({ type: "text", text: "from backup" });
    expect(primary.aborted).toBe(true);
    expect(switches).toEqual(["primary->scripted"]);
  });

  it("keeps the first model when it answers within the stall limit", async () => {
    const primary = new SlowProvider("primary", 5);
    const backup = new ScriptedProvider([[{ type: "text", text: "unused" }]]);
    const events = await collect(new FallbackProvider([primary, backup], { stallMs: 200 }));
    expect(events).toEqual([{ type: "text", text: "primary" }, { type: "done" }]);
    expect(backup.requests).toHaveLength(0);
  });

  it("keeps the first model running and uses it when it answers before the backup", async () => {
    const primary = new SlowProvider("primary", 40);
    const backup = new SlowProvider("backup", 200);
    const events = await collect(new FallbackProvider([primary, backup], { stallMs: 20 }));
    expect(events).toEqual([{ type: "text", text: "primary" }, { type: "done" }]);
    expect(backup.calls).toBe(1);
    expect(backup.aborted).toBe(true);
    expect(primary.aborted).toBe(false);
  });

  it("tries the next model when a hedged backup is out of capacity", async () => {
    const primary = new SlowProvider("primary");
    const busy = new FailingProvider("busy", new RateLimitError("quota"));
    const third = new SlowProvider("third", 5);
    const events = await collect(new FallbackProvider([primary, busy, third], { stallMs: 20 }));
    expect(events).toContainEqual({ type: "text", text: "third" });
  });

  it("keeps waiting for the main model when a hedged backup fails for another reason", async () => {
    // A backup with a bad API key must not cancel the main model that is still working.
    class AuthError extends Error {
      status = 401;
    }
    const primary = new SlowProvider("primary", 60);
    const broken = new FailingProvider("broken", new AuthError("invalid x-api-key"));
    const events = await collect(new FallbackProvider([primary, broken], { stallMs: 20 }));
    expect(events).toEqual([{ type: "text", text: "primary" }, { type: "done" }]);
    expect(primary.aborted).toBe(false);
  });

  it("rethrows a backup's own error once no other model is still running", async () => {
    class AuthError extends Error {
      status = 401;
    }
    const primary = new FailingProvider("primary", new RateLimitError("quota"));
    const broken = new FailingProvider("broken", new AuthError("invalid x-api-key"));
    await expect(collect(new FallbackProvider([primary, broken]))).rejects.toThrow("invalid x-api-key");
  });

  it("gives the last model all the time it needs", async () => {
    const primary = new SlowProvider("primary");
    const last = new SlowProvider("last", 60);
    const events = await collect(new FallbackProvider([primary, last], { stallMs: 20 }));
    expect(events).toContainEqual({ type: "text", text: "last" });
    expect(last.aborted).toBe(false);
  });

  it("skips a stalled model on the next request while it cools down", async () => {
    const primary = new SlowProvider("primary");
    const backup = new ScriptedProvider([[{ type: "text", text: "a" }], [{ type: "text", text: "b" }]]);
    const provider = new FallbackProvider([primary, backup], { stallMs: 20 });
    await collect(provider);
    await collect(provider);
    expect(primary.calls).toBe(1);
  });

  it("does not switch when the caller's request is aborted", async () => {
    const controller = new AbortController();
    const primary = new SlowProvider("primary");
    const backup = new ScriptedProvider([[{ type: "text", text: "unused" }]]);
    const pending = collect(new FallbackProvider([primary, backup], { stallMs: 1000 }), request(controller.signal));
    controller.abort();
    await expect(pending).rejects.toThrow("aborted");
    expect(backup.requests).toHaveLength(0);
  });
});

describe("LLM_FALLBACK_AFTER_MS", () => {
  it("defaults to 4000 ms and can be turned off with 0", () => {
    expect(testConfig().LLM_FALLBACK_AFTER_MS).toBe(4000);
    expect(testConfig({ LLM_FALLBACK_AFTER_MS: "0" }).LLM_FALLBACK_AFTER_MS).toBe(0);
  });
});

describe("fallbackReason", () => {
  it("names stalls and capacity errors for the logs", () => {
    expect(fallbackReason(new StallError("m", 10))).toBe("stalled");
    expect(fallbackReason(new RateLimitError("quota"))).toBe("out of capacity");
  });
});
