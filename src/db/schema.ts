import { drizzle } from "drizzle-orm/d1";
import * as authSchema from "./auth-schema";
import * as appSchema from "./app-schema";

export * from "./auth-schema";
export * from "./app-schema";
export { authSchema, appSchema };

export const schema = { ...authSchema, ...appSchema };
export type Schema = typeof schema;

export function createDb(d1: D1Database) {
  return drizzle(d1, { schema });
}
