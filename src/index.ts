import { configWarnings, loadConfig } from "./config.js";
import { createProvider } from "./llm/index.js";
import { buildServer } from "./server.js";

const config = loadConfig();
const provider = createProvider(config);
const app = await buildServer({ config, provider });

try {
  await app.listen({ port: config.PORT, host: config.HOST });
  app.log.info(
    { provider: provider.name, model: provider.model, publicBaseUrl: config.PUBLIC_BASE_URL ?? "(not set)" },
    "voice agent ready — point your Twilio number's voice webhook to POST {PUBLIC_BASE_URL}/voice",
  );
  for (const warning of configWarnings(config)) app.log.warn(warning);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}
