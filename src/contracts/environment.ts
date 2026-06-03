import { z } from "zod";

export const EnvironmentProfileSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  teamId: z.string().nullable(),
  repoOwner: z.string(),
  repoName: z.string(),
  name: z.string(),
  baseImage: z.string().nullable(),
  packageManager: z.string().nullable(),
  installCommands: z.array(z.string()).nullable(),
  setupCommands: z.array(z.string()).nullable(),
  testCommands: z.array(z.string()).nullable(),
  lintCommands: z.array(z.string()).nullable(),
  buildCommands: z.array(z.string()).nullable(),
  startCommands: z.array(z.string()).nullable(),
  servicesJson: z.string().nullable(),
  requiredSecrets: z.array(z.string()).nullable(),
  generatedFilesJson: z.string().nullable(),
  networkPolicyJson: z.string().nullable(),
  validationStatus: z.string(),
  lastVerifiedCommit: z.string().nullable(),
  lastVerifiedAt: z.string().nullable(),
  createdByUserId: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type EnvironmentProfile = z.infer<typeof EnvironmentProfileSchema>;

export const CreateEnvironmentBodySchema = z.object({
  repoOwner: z.string(),
  repoName: z.string(),
  name: z.string(),
  teamId: z.string().nullable().optional(),
  baseImage: z.string().nullable().optional(),
  packageManager: z.string().nullable().optional(),
  installCommands: z.array(z.string()).optional(),
  setupCommands: z.array(z.string()).optional(),
  testCommands: z.array(z.string()).optional(),
  lintCommands: z.array(z.string()).optional(),
  buildCommands: z.array(z.string()).optional(),
  startCommands: z.array(z.string()).optional(),
  servicesJson: z.string().nullable().optional(),
  requiredSecrets: z.array(z.string()).optional(),
  generatedFilesJson: z.string().nullable().optional(),
  networkPolicyJson: z.string().nullable().optional(),
});

export type CreateEnvironmentBody = z.infer<typeof CreateEnvironmentBodySchema>;

export const EnvironmentSecretStatusSchema = z.object({
  environmentId: z.string(),
  required: z.array(z.string()),
  present: z.array(z.string()),
  missing: z.array(z.string()),
});

export type EnvironmentSecretStatus = z.infer<typeof EnvironmentSecretStatusSchema>;

export const EnvironmentListSchema = z.array(EnvironmentProfileSchema);
export type EnvironmentList = z.infer<typeof EnvironmentListSchema>;
