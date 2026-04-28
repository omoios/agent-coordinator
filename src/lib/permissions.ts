import { createAccessControl } from "better-auth/plugins/access";

const statement = {
  organization: ["update", "delete"],
  member: ["create", "update", "delete"],
  invitation: ["create", "read", "cancel"],
  team: ["create", "read", "update", "delete"],
  ac: ["create", "read", "update", "delete"],
  session: ["create", "read", "update", "delete"],
  project: ["create", "read", "update", "delete"],
  billing: ["manage"],
} as const;

export const ac = createAccessControl(statement);

export const owner = ac.newRole({
  organization: ["update", "delete"],
  member: ["create", "update", "delete"],
  invitation: ["create", "read", "cancel"],
  team: ["create", "read", "update", "delete"],
  ac: ["create", "read", "update", "delete"],
  session: ["create", "read", "update", "delete"],
  project: ["create", "read", "update", "delete"],
  billing: ["manage"],
});

export const admin = ac.newRole({
  organization: ["update"],
  member: ["create", "update", "delete"],
  invitation: ["create"],
  team: ["create", "read", "update"],
  session: ["create", "read", "update"],
  project: ["create", "read", "update"],
  billing: ["manage"],
});

export const member = ac.newRole({
  session: ["read"],
  project: ["read"],
  team: ["read"],
});
