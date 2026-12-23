// Prisma CLI configuration. Settings come from the raw settings layer (same `.env` load order
// as the server) without full validation, so `prisma generate` works before `.env` exists.
import { defineConfig } from "@prisma/config";
import { readEnvVar } from "./src/config/raw-env.js";

// Migrations need a direct connection; where the app goes through a pooler, set DIRECT_URL.
const migrationUrl = readEnvVar("DIRECT_URL") ?? readEnvVar("DATABASE_URL");

export default defineConfig({
  schema: "prisma/schema",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: migrationUrl,
  },
});
