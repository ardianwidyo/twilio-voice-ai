/** Neon Functions entry point (deployed by neon.ts). */
import { neon } from "@neondatabase/serverless";
import { upgradeWebSocket, waitUntil } from "@neon/functions";
import { configWarnings, loadConfig } from "../config.js";
import { createProvider } from "../llm/index.js";
import { createNeonHandler } from "./handler.js";
import { consoleLogger } from "./logger.js";
import { NeonState } from "./state.js";

async function start() {
  const config = loadConfig();
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is missing.");
  const sql = neon(process.env.DATABASE_URL);
  for (const warning of configWarnings(config)) console.warn(warning);
  return createNeonHandler({
    config,
    provider: createProvider(config, {
      onFallback: (from, to) => console.warn(`llm switching to backup model: ${from} -> ${to}`),
      onRacerError: (model) => console.error(`llm backup failed: ${model}`),
    }),
    state: new NeonState((text, params) => sql.query(text, params), {
      monthlySeconds: config.MONTHLY_CALL_MINUTES * 60,
      callSeconds: config.MAX_CALL_MINUTES * 60,
      outboundPerHour: config.OUTBOUND_CALLS_PER_HOUR,
    }),
    upgrade: (request) => upgradeWebSocket(request),
    waitUntil,
    logger: consoleLogger(config.LOG_LEVEL),
  });
}

const ready = start();
ready.catch((err: unknown) => console.error("startup failed:", err instanceof Error ? err.message : err));

const handler = {
  async fetch(request: Request): Promise<Response> {
    try {
      return await (await ready)(request);
    } catch (err) {
      console.error("request failed:", err instanceof Error ? err.message : err);
      return new Response("Service unavailable", { status: 503 });
    }
  },
};

export default handler;
