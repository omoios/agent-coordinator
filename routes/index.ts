import { defineHandler } from "void";

export const GET = defineHandler((c) => {
  return c.text("agent-coordinator");
});