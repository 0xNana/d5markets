import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    // Generate does not need a live database. Runtime still requires DATABASE_URL
    // before the API will enable Postgres persistence.
    url: process.env.DATABASE_URL ?? "postgresql://d5:d5password@127.0.0.1:5432/d5markets?schema=public",
  },
});
