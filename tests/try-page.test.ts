import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildServer } from "../src/server.js";
import { MockProvider } from "../src/llm/mock.js";
import { createRateLimiter } from "../src/rate-limit.js";
import { testConfig } from "./helpers.js";

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const AUTH = { authorization: "Bearer t0ken" };

async function startServer(overrides: Record<string, string> = {}, create?: (opts: unknown) => Promise<{ sid: string }>) {
  const created: unknown[] = [];
  const fakeClient = {
    calls: { create: create ?? (async (opts: unknown) => (created.push(opts), { sid: `CA${created.length}` })) },
  };
  const config = testConfig({ OUTBOUND_CALL_TOKEN: "t0ken", TWILIO_PHONE_NUMBER: "+15550009999", ...overrides });
  app = await buildServer({ config, provider: new MockProvider(), logger: false, twilioClient: fakeClient as never });
  return { app, created };
}

describe("createRateLimiter", () => {
  it("allows up to the limit within the window, then refuses", () => {
    const limiter = createRateLimiter({ limit: 2, windowMs: 1000, now: () => 0 });
    expect([limiter.tryTake(), limiter.tryTake(), limiter.tryTake()]).toEqual([true, true, false]);
  });

  it("allows again once the oldest call leaves the window", () => {
    let now = 0;
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000, now: () => now });
    limiter.tryTake();
    now = 999;
    expect(limiter.tryTake()).toBe(false);
    now = 1000;
    expect(limiter.tryTake()).toBe(true);
  });
});

describe("GET /try", () => {
  it("serves the judge page with a form that posts to the outbound trigger", async () => {
    const { app } = await startServer();
    const res = await app.inject({ method: "GET", url: "/try" });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.body).toContain("DispatchLine");
    expect(res.body).toContain("/calls/outbound");
    expect(res.body).toContain('name="to"');
    expect(res.body).toContain('name="code"');
  });

  it("never embeds the access token in the page", async () => {
    const { app } = await startServer();
    const res = await app.inject({ method: "GET", url: "/try" });
    expect(res.body).not.toContain("t0ken");
  });

  it("sends a restrictive Content-Security-Policy", async () => {
    const { app } = await startServer();
    const res = await app.inject({ method: "GET", url: "/try" });
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(res.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  });

  it("is not served when outbound calls are disabled", async () => {
    const { app } = await startServer({ OUTBOUND_CALL_TOKEN: "" });
    const res = await app.inject({ method: "GET", url: "/try" });
    expect(res.statusCode).toBe(404);
  });
});

describe("POST /calls/outbound limits and errors", () => {
  it("refuses with 429 once the hourly call limit is used up", async () => {
    const { app, created } = await startServer({ OUTBOUND_CALLS_PER_HOUR: "2" });
    const call = () => app.inject({ method: "POST", url: "/calls/outbound", payload: { to: "+6281234567890" }, headers: AUTH });

    const results = [await call(), await call(), await call()];

    expect(results.map((r) => r.statusCode)).toEqual([200, 200, 429]);
    expect(results[2]?.json().error).toMatch(/limit/i);
    expect(created).toHaveLength(2);
  });

  it("does not use up the limit on unauthorized or invalid requests", async () => {
    const { app } = await startServer({ OUTBOUND_CALLS_PER_HOUR: "1" });
    await app.inject({ method: "POST", url: "/calls/outbound", payload: { to: "+6281234567890" } });
    await app.inject({ method: "POST", url: "/calls/outbound", payload: { to: "0812" }, headers: AUTH });
    const ok = await app.inject({ method: "POST", url: "/calls/outbound", payload: { to: "+6281234567890" }, headers: AUTH });
    expect(ok.statusCode).toBe(200);
  });

  it("returns a readable 502 when Twilio refuses the call", async () => {
    const refuse = async () => {
      throw Object.assign(new Error("The number +62... is unverified"), { status: 400, code: 21219 });
    };
    const { app } = await startServer({}, refuse);
    const res = await app.inject({ method: "POST", url: "/calls/outbound", payload: { to: "+6281234567890" }, headers: AUTH });

    expect(res.statusCode).toBe(502);
    expect(res.json().error).toMatch(/could not place the call/i);
  });

  it("defaults to 10 calls per hour", () => {
    expect(testConfig().OUTBOUND_CALLS_PER_HOUR).toBe(10);
  });
});
