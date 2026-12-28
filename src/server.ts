import { timingSafeEqual } from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import formbody from "@fastify/formbody";
import websocket from "@fastify/websocket";
import twilio from "twilio";
import { z } from "zod";
import type { AppConfig } from "./config.js";
import { getPersona, outboundCallbackParameters } from "./agent/personas.js";
import { defaultTools, dispatchTools } from "./agent/tools.js";
import { DispatchStore, maskPhone } from "./dispatch/store.js";
import type { LlmProvider } from "./llm/types.js";
import { openRelayConnection } from "./relay/connection.js";
import type { CallSession } from "./relay/session.js";
import { createRateLimiter } from "./rate-limit.js";
import { TRY_PAGE_CSP, tryPageHtml } from "./try-page.js";
import { atCapacityTwiml, conversationRelayTwiml, handoffTwiml, transferResultTwiml } from "./twiml.js";

const HOUR_MS = 60 * 60 * 1000;

/** What a serverless host adds: state shared between instances and a cap on call time. */
export interface HostHooks {
  /** Path of the relay WebSocket for the next call. Defaults to /relay. */
  relayPath?: () => string;
  /** False when no more calls may start (monthly budget used up). */
  canStartCall?: () => Promise<boolean>;
  /** Loads tickets written by other instances into `dispatchStore`. */
  syncTickets?: () => Promise<void>;
  /** Replaces the in-memory hourly outbound limiter. */
  takeOutbound?: () => Promise<boolean>;
}

export interface BuildOptions {
  config: AppConfig;
  provider: LlmProvider;
  /** Inject a Twilio REST client in tests. */
  twilioClient?: Pick<twilio.Twilio, "calls">;
  /** Inject a DispatchStore in tests. */
  dispatchStore?: DispatchStore;
  logger?: boolean | object;
  host?: HostHooks;
}

export async function buildServer({
  config,
  provider,
  twilioClient,
  dispatchStore,
  logger,
  host = {},
}: BuildOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: logger ?? {
      level: config.LOG_LEVEL,
      ...(process.env.NODE_ENV !== "production" ? { transport: { target: "pino-pretty" } } : {}),
    },
    trustProxy: true,
  });

  await app.register(formbody);
  await app.register(websocket);

  const persona = getPersona(config.AGENT_PERSONA);
  const store = dispatchStore ?? new DispatchStore(config.DISPATCH_STORE_PATH);
  const humanFallback = Boolean(config.HUMAN_FALLBACK_NUMBER);
  const tools =
    persona.key === "dispatchline"
      ? dispatchTools({ store, humanFallback })
      : defaultTools({ humanFallback });
  const activeSessions = new Set<CallSession>();

  /** Fails closed: without a readable budget there is no limit on cost. */
  const canStartCall = async (req: FastifyRequest): Promise<boolean> => {
    if (!host.canStartCall) return true;
    try {
      return await host.canStartCall();
    } catch (err) {
      req.log.error({ err: String(err) }, "call budget check failed");
      return false;
    }
  };
  const syncTickets = async (req: FastifyRequest): Promise<void> => {
    try {
      await host.syncTickets?.();
    } catch (err) {
      req.log.error({ err: String(err) }, "ticket sync failed");
    }
  };

  /** Base URL Twilio used to reach us (needed for wss:// URL and signature checks). */
  const baseUrl = (req: FastifyRequest): string =>
    config.PUBLIC_BASE_URL?.replace(/\/$/, "") ?? `${req.protocol}://${req.host}`;

  const verifyTwilio = (req: FastifyRequest): boolean => {
    if (!config.TWILIO_VALIDATE_SIGNATURE) return true;
    if (!config.TWILIO_AUTH_TOKEN) {
      req.log.warn("TWILIO_VALIDATE_SIGNATURE=true but TWILIO_AUTH_TOKEN is missing; rejecting request");
      return false;
    }
    const signature = req.headers["x-twilio-signature"];
    if (typeof signature !== "string") return false;
    const url = baseUrl(req) + req.url;
    return twilio.validateRequest(config.TWILIO_AUTH_TOKEN, signature, url, (req.body ?? {}) as Record<string, string>);
  };

  app.get("/", async () => ({
    ok: true,
    service: "DispatchLine",
    health: "/health",
    ...(config.OUTBOUND_CALL_TOKEN ? { try: "/try" } : {}),
  }));

  app.get("/health", async () => ({
    ok: true,
    provider: provider.name,
    model: provider.model,
    persona: persona.key,
    activeCalls: activeSessions.size,
  }));

  // Twilio "A call comes in" webhook (and the URL used for outbound calls).
  app.post("/voice", async (req, reply) => {
    if (!verifyTwilio(req)) return reply.code(403).send("Invalid Twilio signature");
    if (!(await canStartCall(req))) {
      req.log.warn("call refused: monthly call budget used up or unreadable");
      return reply.type("text/xml").send(atCapacityTwiml());
    }
    const relayPath = host.relayPath?.();
    const query = (req.query ?? {}) as Record<string, string | undefined>;
    const mode = query.mode === "outbound_callback" ? "outbound_callback" : undefined;
    const ticketId = query.ticketId?.trim() || undefined;

    if (mode === "outbound_callback") {
      if (ticketId) await syncTickets(req);
      const ticket = ticketId ? store.getById(ticketId) : undefined;
      const customParameters = outboundCallbackParameters(ticket, ticketId);
      const greetingOverride = customParameters.greeting;
      return reply
        .type("text/xml")
        .send(conversationRelayTwiml(config, persona, baseUrl(req), { greetingOverride, customParameters, relayPath }));
    }

    return reply.type("text/xml").send(conversationRelayTwiml(config, persona, baseUrl(req), { relayPath }));
  });

  // <Connect action>: called after the ConversationRelay session ends.
  app.post("/voice/handoff", async (req, reply) => {
    if (!verifyTwilio(req)) return reply.code(403).send("Invalid Twilio signature");
    const body = (req.body ?? {}) as Record<string, string | undefined>;
    req.log.info({ callSid: body.CallSid, status: body.SessionStatus, handoff: body.HandoffData }, "relay session finished");
    return reply.type("text/xml").send(handoffTwiml(body.HandoffData, config.HUMAN_FALLBACK_NUMBER, baseUrl(req)));
  });

  // <Dial action>: called when the transfer to a human ends or could not connect.
  app.post("/voice/transfer-result", async (req, reply) => {
    if (!verifyTwilio(req)) return reply.code(403).send("Invalid Twilio signature");
    const body = (req.body ?? {}) as Record<string, string | undefined>;
    req.log.info({ callSid: body.CallSid, status: body.DialCallStatus, seconds: body.DialCallDuration }, "transfer finished");
    return reply.type("text/xml").send(transferResultTwiml(body.DialCallStatus));
  });

  // Judge page that triggers an outbound call (only when outbound calls are enabled).
  app.get("/try", async (_req, reply) => {
    if (!config.OUTBOUND_CALL_TOKEN) return reply.code(404).send({ error: "Outbound calls are disabled" });
    return reply
      .type("text/html; charset=utf-8")
      .header("content-security-policy", TRY_PAGE_CSP)
      .header("x-content-type-options", "nosniff")
      .header("referrer-policy", "no-referrer")
      .send(tryPageHtml());
  });

  // Outbound trigger so judges can get a call on their own phone.
  const outboundLimiter = createRateLimiter({ limit: config.OUTBOUND_CALLS_PER_HOUR, windowMs: HOUR_MS });
  const OutboundBody = z.object({
    to: z.string().regex(/^\+[1-9]\d{6,14}$/, "Use E.164 format, e.g. +14155550123"),
    ticketId: z.string().regex(/^DL-\d{4}$/i, "Use DL-XXXX format, e.g. DL-1001").optional(),
    mode: z.enum(["inbound_triage", "outbound_callback"]).optional(),
  });
  app.post("/calls/outbound", async (req, reply) => {
    if (!config.OUTBOUND_CALL_TOKEN) return reply.code(404).send({ error: "Outbound calls are disabled" });
    if (!isBearer(req.headers.authorization, config.OUTBOUND_CALL_TOKEN)) {
      return reply.code(401).send({ error: "Unauthorized" });
    }
    const parsed = OutboundBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message });

    const client =
      twilioClient ??
      (config.TWILIO_ACCOUNT_SID && config.TWILIO_AUTH_TOKEN
        ? twilio(config.TWILIO_ACCOUNT_SID, config.TWILIO_AUTH_TOKEN)
        : undefined);
    if (!client || !config.TWILIO_PHONE_NUMBER) {
      return reply.code(500).send({ error: "Twilio credentials or TWILIO_PHONE_NUMBER missing" });
    }

    if (!(await canStartCall(req))) {
      return reply.code(429).send({ error: "This month's call time is used up." });
    }
    if (!(host.takeOutbound ? await host.takeOutbound() : outboundLimiter.tryTake())) {
      req.log.warn("outbound call limit reached");
      return reply.code(429).send({ error: "Call limit reached for this hour. Please try again later." });
    }

    const effectiveMode =
      parsed.data.mode ?? (persona.key === "dispatchline" ? "outbound_callback" : undefined);
    if (effectiveMode === "outbound_callback") await syncTickets(req);
    const matchedTicketId =
      parsed.data.ticketId?.toUpperCase() ??
      (effectiveMode === "outbound_callback" ? store.getActiveByCaller(parsed.data.to)?.ticketId : undefined);

    const voiceUrl = new URL(`${baseUrl(req)}/voice`);
    if (effectiveMode === "outbound_callback") {
      voiceUrl.searchParams.set("mode", "outbound_callback");
      if (matchedTicketId) voiceUrl.searchParams.set("ticketId", matchedTicketId);
    }

    let call: { sid: string };
    try {
      call = await client.calls.create({ to: parsed.data.to, from: config.TWILIO_PHONE_NUMBER, url: voiceUrl.toString() });
    } catch (err) {
      // Twilio messages can contain the full phone number, so only its error code and status are logged.
      const { code, status } = err as { code?: unknown; status?: unknown };
      req.log.error({ to: maskPhone(parsed.data.to), code, status }, "twilio refused the outbound call");
      return reply.code(502).send({ error: "Twilio could not place the call. Check the number and try again." });
    }
    req.log.info(
      { callSid: call.sid, to: maskPhone(parsed.data.to), ...(matchedTicketId ? { ticketId: matchedTicketId } : {}) },
      "outbound call created",
    );
    return { callSid: call.sid, ...(matchedTicketId ? { ticketId: matchedTicketId } : {}) };
  });

  // ConversationRelay WebSocket.
  app.get("/relay", { websocket: true }, (socket, req) => {
    const relay = openRelayConnection({
      config,
      provider,
      persona,
      tools,
      logger: req.log,
      send: (msg) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
      },
    });
    activeSessions.add(relay.session);
    socket.on("message", (data) => relay.onMessage(data.toString()));
    socket.on("close", () => {
      activeSessions.delete(relay.session);
      relay.onClose();
    });
  });

  return app;
}

/** Constant-time check of an `Authorization: Bearer <token>` header. */
function isBearer(header: string | undefined, token: string): boolean {
  const given = Buffer.from(header ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
