import { z } from "zod";

export const SecretSummarySchema = z
  .object({
    key: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
    repoOwner: z.string().nullable().optional(),
    repoName: z.string().nullable().optional(),
    excludedRepos: z.string().nullable().optional(),
    status: z.enum(["active", "disabled", "revoked"]).nullable().optional(),
  })
  ;

export type SecretSummary = z.infer<typeof SecretSummarySchema>;

export const SetSecretBodySchema = z.object({
  value: z.string().min(1),
  excluded_repos: z.array(z.string()).optional(),
});

export type SetSecretBody = z.infer<typeof SetSecretBodySchema>;

export const SetSecretStatusBodySchema = z.object({
  status: z.enum(["active", "disabled"]),
});

export type SetSecretStatusBody = z.infer<typeof SetSecretStatusBodySchema>;

export const SecretQuerySchema = z.object({
  repo: z.string().optional(),
  scope: z
    .enum(["org", "repo", "team", "environment", "user"])
    .optional()
    ,
  teamId: z.string().optional(),
  environmentProfileId: z.string().optional(),
  userId: z.string().optional(),
});

export type SecretQuery = z.infer<typeof SecretQuerySchema>;

export const SecretListSchema = z.array(SecretSummarySchema);
