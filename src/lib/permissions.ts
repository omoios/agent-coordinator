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
  secret: ["read_metadata", "use_runtime", "create", "update", "delete"],
  environment: ["read", "use", "create", "update", "delete"],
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
  secret: ["read_metadata", "use_runtime", "create", "update", "delete"],
  environment: ["read", "use", "create", "update", "delete"],
});

export const admin = ac.newRole({
  organization: ["update"],
  member: ["create", "update", "delete"],
  invitation: ["create"],
  team: ["create", "read", "update"],
  session: ["create", "read", "update"],
  project: ["create", "read", "update"],
  billing: ["manage"],
  secret: ["read_metadata", "create", "update", "delete"],
  environment: ["read", "use", "create", "update", "delete"],
});

export const member = ac.newRole({
  session: ["read"],
  project: ["read"],
  team: ["read"],
  secret: ["read_metadata"],
  environment: ["read", "use"],
});
