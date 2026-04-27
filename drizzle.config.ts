import type { Config } from "drizzle-kit";

export default {
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "sqlite",
  driver: "d1-http",
  dbCredentials: {
    accountId: "c73ac474674dbae4fea4f1d2e89b92d8",
    databaseId: "a0d8422f-79b7-4f3b-aa35-01091afafb93",
    token: process.env.CLOUDFLARE_API_TOKEN!,
  },
} satisfies Config;
