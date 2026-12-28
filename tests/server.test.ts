import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import twilio from "twilio";
import type { FastifyInstance } from "fastify";
import { buildServer } from "../src/server.js";
import { DispatchStore } from "../src/dispatch/store.js";
import { MockProvider } from "../src/llm/mock.js";
import { handoffTwiml, transferResultTwiml } from "../src/twiml.js";
import { testConfig } from "./helpers.js";

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe("HTTP routes", () => {
  it("returns readiness JSON on GET /", async () => {
    app = await buildServer({ config: testConfig(), provider: new MockProvider(), logger: false });
    const res = await app.inject({ method: "GET", url: "/" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, service: "DispatchLine", health: "/health" });

    await app.close();
    app = await buildServer({
      config: testConfig({ OUTBOUND_CALL_TOKEN: "t0ken" }),
      provider: new MockProvider(),
      logger: false,
    });
    const withTry = await app.inject({ method: "GET", url: "/" });
    expect(withTry.statusCode).toBe(200);
    expect(withTry.json()).toEqual({ ok: true, service: "DispatchLine", health: "/health", try: "/try" });
  });

  it("returns ConversationRelay TwiML on /voice", async () => {
    app = await buildServer({ config: testConfig(), provider: new MockProvider(), logger: false });
    const res = await app.inject({ method: "POST", url: "/voice", payload: "CallSid=CA1", headers: { "content-type": "application/x-www-form-urlencoded" } });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/xml");
    expect(res.body).toContain("<ConversationRelay");
    expect(res.body).toContain('url="wss://example.ngrok.app/relay"');
    expect(res.body).toContain('action="https://example.ngrok.app/voice/handoff"');
  });

  it("rejects /voice without a valid Twilio signature when validation is on", async () => {
    const config = testConfig({ TWILIO_VALIDATE_SIGNATURE: "true", TWILIO_AUTH_TOKEN: "secret" });
    app = await buildServer({ config, provider: new MockProvider(), logger: false });
    const bad = await app.inject({ method: "POST", url: "/voice", payload: "CallSid=CA1", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": "nope" } });
    expect(bad.statusCode).toBe(403);

    const params = { CallSid: "CA1" };
    const signature = twilio.getExpectedTwilioSignature("secret", "https://example.ngrok.app/voice", params);
    const good = await app.inject({ method: "POST", url: "/voice", payload: "CallSid=CA1", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature } });
    expect(good.statusCode).toBe(200);
  });

  it("protects and performs the outbound call trigger", async () => {
    const created: unknown[] = [];
    const fakeClient = { calls: { create: async (opts: unknown) => (created.push(opts), { sid: "CA_OUT" }) } };
    const config = testConfig({ OUTBOUND_CALL_TOKEN: "t0ken", TWILIO_PHONE_NUMBER: "+15550009999" });
    app = await buildServer({ config, provider: new MockProvider(), logger: false, twilioClient: fakeClient as never });

    const unauth = await app.inject({ method: "POST", url: "/calls/outbound", payload: { to: "+6281234567890" } });
    expect(unauth.statusCode).toBe(401);

    const badNumber = await app.inject({ method: "POST", url: "/calls/outbound", payload: { to: "0812" }, headers: { authorization: "Bearer t0ken" } });
    expect(badNumber.statusCode).toBe(400);

    const ok = await app.inject({ method: "POST", url: "/calls/outbound", payload: { to: "+6281234567890" }, headers: { authorization: "Bearer t0ken" } });
    expect(ok.json()).toEqual({ callSid: "CA_OUT" });
    expect(created[0]).toEqual({ to: "+6281234567890", from: "+15550009999", url: "https://example.ngrok.app/voice" });
  });

  it("rings a DispatchLine caller as a fresh triage call when mode is inbound_triage", async () => {
    const created: Array<{ url: string }> = [];
    const fakeClient = { calls: { create: async (opts: { url: string }) => (created.push(opts), { sid: "CA_TRIAGE" }) } };
    const config = testConfig({ OUTBOUND_CALL_TOKEN: "t0ken", TWILIO_PHONE_NUMBER: "+15550009999", AGENT_PERSONA: "dispatchline" });
    app = await buildServer({ config, provider: new MockProvider(), logger: false, twilioClient: fakeClient as never });

    const res = await app.inject({
      method: "POST",
      url: "/calls/outbound",
      payload: { to: "+6281234567890", mode: "inbound_triage" },
      headers: { authorization: "Bearer t0ken" },
    });

    expect(res.statusCode).toBe(200);
    expect(created[0]?.url).toBe("https://example.ngrok.app/voice");
  });

  it("dials the human fallback only for live-agent-handoff", () => {
    const base = "https://example.ngrok.app";
    expect(handoffTwiml(JSON.stringify({ reasonCode: "live-agent-handoff" }), "+15551230000", base)).toContain(
      '<Dial action="https://example.ngrok.app/voice/transfer-result">+15551230000</Dial>',
    );
    expect(handoffTwiml(JSON.stringify({ reasonCode: "end-call" }), "+15551230000", base)).toContain("<Hangup/>");
    expect(handoffTwiml(undefined, undefined, base)).toContain("<Hangup/>");
  });

  it.each(["busy", "no-answer", "failed", undefined])("gives 911 advice when the transfer ends as %s", (status) => {
    const twiml = transferResultTwiml(status);

    expect(twiml).toMatch(/<Say>[^<]*no one is available[^<]*911[^<]*<\/Say><Hangup\/>/i);
  });

  it.each(["completed", "answered"])("just hangs up after a transfer that was %s", (status) => {
    expect(transferResultTwiml(status)).not.toContain("<Say>");
    expect(transferResultTwiml(status)).toContain("<Hangup/>");
  });

  it("answers Twilio's signed transfer result and rejects unsigned ones", async () => {
    const config = testConfig({ TWILIO_VALIDATE_SIGNATURE: "true", TWILIO_AUTH_TOKEN: "secret" });
    app = await buildServer({ config, provider: new MockProvider(), logger: false });
    const params = { CallSid: "CA1", DialCallStatus: "busy" };
    const post = (signature: string) =>
      app!.inject({
        method: "POST",
        url: "/voice/transfer-result",
        payload: new URLSearchParams(params).toString(),
        headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature },
      });

    const good = await post(twilio.getExpectedTwilioSignature("secret", "https://example.ngrok.app/voice/transfer-result", params));

    expect((await post("nope")).statusCode).toBe(403);
    expect(good.statusCode).toBe(200);
    expect(good.headers["content-type"]).toContain("text/xml");
    expect(good.body).toContain("911");
  });

  it("emits outbound_callback greeting and <Parameter> tags on /voice and forwards ticketId from /calls/outbound", async () => {
    const store = new DispatchStore();
    store.createTicket({
      callerPhone: "+14155551234",
      serviceType: "flat_tire",
      location: "I-95 Exit 42",
      zipCode: "94107",
      vehicleDescription: "blue Toyota Camry",
      callerSafe: true,
    });

    const created: Array<{ to: string; from: string; url: string }> = [];
    const fakeClient = {
      calls: { create: async (opts: { to: string; from: string; url: string }) => (created.push(opts), { sid: "CA_CB" }) },
    };
    const config = testConfig({
      AGENT_PERSONA: "dispatchline",
      OUTBOUND_CALL_TOKEN: "t0ken",
      TWILIO_PHONE_NUMBER: "+15550009999",
    });
    app = await buildServer({
      config,
      provider: new MockProvider(),
      dispatchStore: store,
      twilioClient: fakeClient as never,
      logger: false,
    });

    const outRes = await app.inject({
      method: "POST",
      url: "/calls/outbound",
      payload: { to: "+14155551234" },
      headers: { authorization: "Bearer t0ken" },
    });
    expect(outRes.statusCode).toBe(200);
    expect(outRes.json()).toEqual({ callSid: "CA_CB", ticketId: "DL-1001" });
    expect(created[0]?.url).toBe("https://example.ngrok.app/voice?mode=outbound_callback&ticketId=DL-1001");

    const voiceRes = await app.inject({
      method: "POST",
      url: "/voice?mode=outbound_callback&ticketId=DL-1001",
      payload: "CallSid=CA_CB",
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    expect(voiceRes.statusCode).toBe(200);
    expect(voiceRes.body).toContain("D-L-1-0-0-1");
    expect(voiceRes.body).toContain('name="mode" value="outbound_callback"');
    expect(voiceRes.body).toContain('name="ticketId" value="DL-1001"');
    expect(voiceRes.body).toContain('name="greeting"');
  });
});

describe("ConversationRelay WebSocket", () => {
  it("answers a prompt end to end", async () => {
    app = await buildServer({ config: testConfig(), provider: new MockProvider(), logger: false });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const { port } = app.server.address() as { port: number };

    const ws = new WebSocket(`ws://127.0.0.1:${port}/relay`);
    await new Promise((r) => ws.once("open", r));
    const tokens: string[] = [];
    const finished = new Promise<void>((resolve) => {
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString()) as { type: string; token: string; last: boolean };
        if (msg.type === "text") tokens.push(msg.token);
        if (msg.type === "text" && msg.last) resolve();
      });
    });
    ws.send(JSON.stringify({ type: "setup", sessionId: "VX", callSid: "CA", from: "+1", to: "+2" }));
    ws.send(JSON.stringify({ type: "prompt", voicePrompt: "testing", last: true }));
    await finished;
    ws.close();
    expect(tokens.join("")).toBe("You said: testing. How else can I help?");
  });
});
