import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { runMigrations } from "./db/migrate.js";

async function start() {
  await runMigrations();

  const app = createApp();
  app.listen(env.PORT, () => {
    console.log(`ViralLens API listening on http://localhost:${env.PORT}`);
  });
}

start().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
