import { createAccessControl } from "better-auth/plugins/access";

const statement = {
  organization: ["update", "delete"],
  member: ["create", "update", "delete"],
  invitation: ["create", "read", "cancel"],
  team: ["create", "read", "update", "delete"],
  ac: ["create", "read", "update", "delete"],
  session: ["create", "read", "update", "delete", "stop"],
  project: ["create", "read", "update", "delete"],
  billing: ["manage"],
  secret: ["read_metadata", "use_runtime", "create", "update", "delete"],
  environment: ["read", "use", "create", "update", "delete"],
  run: ["read"],
  key: ["create"],
} as const;

export const ac = createAccessControl(statement);

export const owner = ac.newRole({
  organization: ["update", "delete"],
  member: ["create", "update", "delete"],
  invitation: ["create", "read", "cancel"],
  team: ["create", "read", "update", "delete"],
  ac: ["create", "read", "update", "delete"],
  session: ["create", "read", "update", "delete", "stop"],
  project: ["create", "read", "update", "delete"],
  billing: ["manage"],
  secret: ["read_metadata", "use_runtime", "create", "update", "delete"],
  environment: ["read", "use", "create", "update", "delete"],
  run: ["read"],
  key: ["create"],
});

export const admin = ac.newRole({
  organization: ["update"],
  member: ["create", "update", "delete"],
  invitation: ["create"],
  team: ["create", "read", "update"],
  session: ["create", "read", "update", "stop"],
  project: ["create", "read", "update"],
  billing: ["manage"],
  secret: ["read_metadata", "create", "update", "delete"],
  environment: ["read", "use", "create", "update", "delete"],
  run: ["read"],
  key: ["create"],
});

export const member = ac.newRole({
  session: ["create", "read"],
  project: ["read"],
  team: ["read"],
  secret: ["read_metadata"],
  environment: ["read", "use"],
  run: ["read"],
});
