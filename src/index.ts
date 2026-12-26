import { createServer } from "node:http";
import { loadConfig } from "./config.js";
import { createApp } from "./http/app.js";
import { createRuntime } from "./mcp/runtime.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const runtime = await createRuntime(config);
  const app = createApp(runtime);
  const server = createServer(app);

  server.listen(config.port, config.host, () => {
    process.stdout.write(
      `${JSON.stringify({
        event: "server.started",
        host: config.host,
        port: config.port,
        adapter: config.adapter,
        resource: `${config.publicBaseUrl}/mcp`,
      })}\n`,
    );
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
