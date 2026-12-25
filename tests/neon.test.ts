import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import twilio from "twilio";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import type { StreamEvent } from "../src/llm/types.js";
import { createNeonHandler } from "../src/neon/handler.js";
import { createRelayToken, isValidRelayToken } from "../src/neon/relay-token.js";
import { NeonState } from "../src/neon/state.js";
import { ScriptedProvider, testConfig } from "./helpers.js";

const BASE = "https://example.ngrok.app";
let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(fs.readFileSync(new URL("../src/neon/schema.sql", import.meta.url), "utf8"));
});
afterAll(() => db.close());
beforeEach(() => db.exec("TRUNCATE tickets, relay_calls, outbound_calls; ALTER SEQUENCE ticket_seq RESTART"));

const makeState = (monthlySeconds = 1200, callSeconds = 600) =>
  new NeonState(async (text, params) => (await db.query<Record<string, unknown>>(text, params)).rows, {
    monthlySeconds,
    callSeconds,
    outboundPerHour: 2,
  });

class FakeSocket extends EventTarget {
  readonly OPEN = 1;
  readyState = 1;
  sent: Array<{ type: string; token?: string }> = [];
  send(raw: string) {
    this.sent.push(JSON.parse(raw));
  }
  close() {
    this.readyState = 3;
    this.dispatchEvent(new Event("close"));
  }
  receive(msg: object) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(msg) }));
  }
}

async function setup(turns: StreamEvent[][] = [], state = makeState()) {
  const sockets: FakeSocket[] = [];
  const work: Promise<unknown>[] = [];
  const created: Array<{ url: string }> = [];
  const handler = await createNeonHandler({
    config: testConfig({
      AGENT_PERSONA: "dispatchline",
      TWILIO_VALIDATE_SIGNATURE: "true",
      TWILIO_AUTH_TOKEN: "secret",
      TWILIO_PHONE_NUMBER: "+15550009999",
      OUTBOUND_CALL_TOKEN: "t0ken",
    }),
    provider: new ScriptedProvider(turns),
    state,
    upgrade: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return { socket: socket as unknown as WebSocket, response: new Response("upgraded") };
    },
    waitUntil: (p) => void work.push(p),
    twilioClient: { calls: { create: async (o: { url: string }) => (created.push(o), { sid: "CA_OUT" }) } } as never,
    logger: false,
  });
  const voice = (path = "/voice") =>
    handler(
      new Request(BASE + path, {
        method: "POST",
        body: new URLSearchParams({ CallSid: "CA1" }),
        headers: { "x-twilio-signature": twilio.getExpectedTwilioSignature("secret", BASE + path, { CallSid: "CA1" }) },
      }),
    );
  const connect = (path: string) => handler(new Request(BASE + path, { headers: { upgrade: "websocket" } }));
  const outbound = (body: object) =>
    handler(
      new Request(`${BASE}/calls/outbound`, {
        method: "POST",
        body: JSON.stringify(body),
        headers: { authorization: "Bearer t0ken", "content-type": "application/json" },
      }),
    );
  return { handler, voice, connect, outbound, sockets, work, created };
}

const relayPathFrom = (twiml: string) => /url="wss:\/\/example\.ngrok\.app([^"]+)"/.exec(twiml)?.[1] ?? "";

describe("relay token", () => {
  it("expires and rejects tampering", () => {
    const token = createRelayToken("k", 1000);
    expect(isValidRelayToken(token, "k", 2000)).toBe(true);
    expect(isValidRelayToken(token, "k", 1000 + 6 * 60_000)).toBe(false);
    expect(isValidRelayToken(token, "other", 2000)).toBe(false);
    expect(isValidRelayToken(token.replace(/^\d+/, "999999999999999"), "k", 2000)).toBe(false);
    expect(isValidRelayToken("junk", "k", 2000)).toBe(false);
  });
});

describe("NeonState", () => {
  it("refuses calls once the monthly budget cannot fit another full call", async () => {
    const state = makeState(1200, 600);
    const first = await state.beginCall();
    expect(await state.beginCall()).toBeDefined();
    expect(await state.hasBudget()).toBe(false);
    expect(await state.beginCall()).toBeUndefined();

    await state.endCall(first ?? "", 30.2);
    expect(await state.hasBudget()).toBe(false); // 600 reserved + 31 used + 600 > 1200
    await db.exec("UPDATE relay_calls SET started_at = now() - interval '40 days'");
    expect(await state.hasBudget()).toBe(true);
  });

  it("caps outbound calls per hour without counting refused ones", async () => {
    const state = makeState();
    expect([await state.takeOutbound(), await state.takeOutbound(), await state.takeOutbound()]).toEqual([true, true, false]);
    expect((await db.query("SELECT 1 FROM outbound_calls")).rows).toHaveLength(2);
  });
});

describe("Neon handler", () => {
  it("serves the HTTP routes", async () => {
    const { handler } = await setup();
    expect(await (await handler(new Request(`${BASE}/health`))).json()).toMatchObject({ ok: true, persona: "dispatchline" });
    const page = await handler(new Request(`${BASE}/try`));
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(await page.text()).toContain("DispatchLine");
    expect((await handler(new Request(`${BASE}/voice`, { method: "POST" }))).status).toBe(403);
  });

  it("only opens the relay with the token from a signed /voice request", async () => {
    const { voice, connect, sockets } = await setup();
    expect((await connect("/relay")).status).toBe(403);
    expect((await connect("/relay/123.abc")).status).toBe(403);
    expect(sockets).toHaveLength(0);

    const path = relayPathFrom(await (await voice()).text());
    expect(path).toMatch(/^\/relay\/\d+\.[0-9a-f]{64}$/);
    expect(await (await connect(path)).text()).toBe("upgraded");
    expect(sockets).toHaveLength(1);
  });

  it("saves the ticket so a later callback on a fresh instance finds it, and records the real duration", async () => {
    const call = await setup([
      [
        {
          type: "tool_call",
          call: {
            id: "t1",
            name: "create_dispatch_ticket",
            args: {
              serviceType: "flat_tire",
              location: "I-95 exit 42",
              zipCode: "94107",
              vehicleDescription: "blue Camry",
              callerSafe: true,
            },
          },
        },
      ],
      [{ type: "text", text: "Help is on the way." }],
    ]);
    await call.connect(relayPathFrom(await (await call.voice()).text()));
    const socket = call.sockets[0]!;
    socket.receive({ type: "setup", sessionId: "VX", callSid: "CA1", from: "+15550001111", to: "+15550009999" });
    socket.receive({ type: "prompt", voicePrompt: "Flat tire, ZIP 94107", last: true });
    await expect.poll(() => socket.sent.map((m) => m.token ?? "").join("")).toContain("Help is on the way.");
    socket.close();
    await Promise.all(call.work);

    expect((await db.query<{ ticket_id: string }>("SELECT ticket_id FROM tickets")).rows).toEqual([{ ticket_id: "DL-1001" }]);
    expect((await db.query<{ seconds: number }>("SELECT seconds FROM relay_calls")).rows[0]?.seconds).toBeLessThan(10);

    const fresh = await setup();
    expect(await (await fresh.outbound({ to: "+15550001111" })).json()).toEqual({ callSid: "CA_OUT", ticketId: "DL-1001" });
    const callbackPath = new URL(fresh.created[0]!.url);
    expect(await (await fresh.voice(callbackPath.pathname + callbackPath.search)).text()).toContain("DL-1001");
  });

  it("refuses new calls politely when the budget is used up or unreadable", async () => {
    const spent = await setup([], makeState(300, 600));
    const twiml = await (await spent.voice()).text();
    expect(twiml).toContain("911");
    expect(twiml).not.toContain("ConversationRelay");
    expect((await spent.outbound({ to: "+15550001111" })).status).toBe(429);
    expect((await spent.connect(`/relay/${createRelayToken("secret")}`)).status).toBe(503);

    const broken = new NeonState(() => Promise.reject(new Error("quota exceeded")), {
      monthlySeconds: 1200,
      callSeconds: 600,
      outboundPerHour: 2,
    });
    expect(await (await (await setup([], broken)).voice()).text()).not.toContain("ConversationRelay");
  });

  it("derives the public URL from Neon's branch variables", () => {
    const config = loadConfig({ NEON_BRANCH_ID: "br-x-1", NEON_FUNCTION_HOST_SUFFIX: ".compute.c-1.us-east-1.aws.neon.tech" });
    expect(config.PUBLIC_BASE_URL).toBe("https://br-x-1-dispatchline.compute.c-1.us-east-1.aws.neon.tech");
  });
});
