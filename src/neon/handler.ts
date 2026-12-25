import type { FastifyInstance, InjectOptions } from "fastify";
import { getPersona } from "../agent/personas.js";
import { dispatchTools, defaultTools } from "../agent/tools.js";
import type { AppConfig } from "../config.js";
import { DispatchStore } from "../dispatch/store.js";
import type { LlmProvider } from "../llm/types.js";
import { openRelayConnection } from "../relay/connection.js";
import type { OutboundMessage } from "../relay/protocol.js";
import { buildServer, type BuildOptions } from "../server.js";
import { createRelayToken, isValidRelayToken } from "./relay-token.js";
import type { NeonState } from "./state.js";

export const TIME_LIMIT_LINE = "I'm sorry, we've reached the time limit for this call. If you're in danger, please dial 911. Goodbye.";
/** Time to speak TIME_LIMIT_LINE before the session ends. */
const TIME_LIMIT_NOTICE_MS = 10_000;

export interface NeonHandlerOptions {
  config: AppConfig;
  provider: LlmProvider;
  state: NeonState;
  upgrade: (request: Request) => { socket: WebSocket; response: Response };
  /** Keeps the function alive until the promise settles. */
  waitUntil: (work: Promise<unknown>) => void;
  twilioClient?: BuildOptions["twilioClient"];
  logger?: BuildOptions["logger"];
}

/**
 * Runs the Fastify app inside a Neon Function: HTTP requests go through `app.inject`, and the relay
 * WebSocket uses the platform's own upgrade. Call behavior stays in CallSession, as everywhere else.
 */
export async function createNeonHandler(opts: NeonHandlerOptions): Promise<(request: Request) => Promise<Response>> {
  const { config, provider, state } = opts;
  if (!config.TWILIO_AUTH_TOKEN) throw new Error("TWILIO_AUTH_TOKEN is required on Neon.");
  const secret = config.TWILIO_AUTH_TOKEN;
  const store = new DispatchStore();

  const app = await buildServer({
    config,
    provider,
    dispatchStore: store,
    twilioClient: opts.twilioClient,
    logger: opts.logger,
    host: {
      relayPath: () => `/relay/${createRelayToken(secret)}`,
      canStartCall: () => state.hasBudget(),
      syncTickets: async () => store.replaceAll(await state.recentTickets()),
      takeOutbound: () => state.takeOutbound(),
    },
  });
  await app.ready();

  return async (request) => {
    const { pathname } = new URL(request.url);
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return forward(app, request);
    const token = /^\/relay\/([^/]+)$/.exec(pathname)?.[1];
    if (!token || !isValidRelayToken(token, secret)) return new Response("Forbidden", { status: 403 });
    return openCall(app, request, opts);
  };
}

async function openCall(app: FastifyInstance, request: Request, opts: NeonHandlerOptions): Promise<Response> {
  const { config, provider, state } = opts;
  const callId = await state.beginCall();
  if (!callId) return new Response("Monthly call budget used up", { status: 503 });

  const started = Date.now();
  const [tickets, firstNumber] = await Promise.all([state.recentTickets(), state.reserveTicketNumber()]);

  // Writes run in order in the background: the caller never waits for the database.
  let writes: Promise<unknown> = Promise.resolve();
  const enqueue = (work: () => Promise<unknown>) => {
    writes = writes.then(work).catch((err: unknown) => app.log.error({ err: String(err) }, "saving call state failed"));
  };
  const numbers = [firstNumber];
  const store = new DispatchStore(undefined, {
    tickets,
    takeNumber: () => {
      const n = numbers.shift();
      if (n === undefined) throw new Error("No ticket number available yet. Try again.");
      enqueue(async () => numbers.push(await state.reserveTicketNumber()));
      return n;
    },
    onSave: (ticket) => enqueue(() => state.saveTicket(ticket)),
  });

  const persona = getPersona(config.AGENT_PERSONA);
  const humanFallback = Boolean(config.HUMAN_FALLBACK_NUMBER);
  const { socket, response } = opts.upgrade(request);
  const send = (msg: OutboundMessage) => {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
  };
  const relay = openRelayConnection({
    config,
    provider,
    persona,
    tools: persona.key === "dispatchline" ? dispatchTools({ store, humanFallback }) : defaultTools({ humanFallback }),
    logger: app.log,
    send,
  });

  const limitMs = config.MAX_CALL_MINUTES * 60_000;
  const notice = setTimeout(() => {
    void relay.session.close();
    send({ type: "text", token: TIME_LIMIT_LINE, last: true });
  }, limitMs - TIME_LIMIT_NOTICE_MS);
  const hardStop = setTimeout(() => {
    send({ type: "end" });
    socket.close();
  }, limitMs);

  socket.addEventListener("message", (event) => relay.onMessage(String(event.data)));
  const closed = new Promise<void>((resolve) => socket.addEventListener("close", () => resolve(), { once: true }));
  opts.waitUntil(
    closed.then(async () => {
      clearTimeout(notice);
      clearTimeout(hardStop);
      relay.onClose();
      enqueue(() => state.endCall(callId, (Date.now() - started) / 1000));
      await writes;
    }),
  );
  return response;
}

async function forward(app: FastifyInstance, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const body = request.method === "GET" || request.method === "HEAD" ? undefined : Buffer.from(await request.arrayBuffer());
  const res = await app.inject({
    method: request.method as InjectOptions["method"],
    url: url.pathname + url.search,
    headers: Object.fromEntries(request.headers),
    payload: body,
  });
  const headers = new Headers();
  for (const [name, value] of Object.entries(res.headers)) {
    if (value === undefined || ["connection", "content-length", "transfer-encoding"].includes(name)) continue;
    for (const v of Array.isArray(value) ? value : [value]) headers.append(name, String(v));
  }
  return new Response(res.rawPayload.length > 0 ? new Uint8Array(res.rawPayload) : null, { status: res.statusCode, headers });
}
