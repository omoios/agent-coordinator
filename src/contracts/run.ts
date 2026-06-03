import { z } from "zod";

export const RunRowSchema = z.object({
  runId: z.string(),
  tenantId: z.string(),
  repoOwner: z.string().nullable(),
  repoName: z.string().nullable(),
    baseBranch: z.string().nullable(),
    actorUserId: z.string().nullable(),
    apiKeyId: z.string().nullable(),
    status: z.string(),
    prUrl: z.string().nullable(),
    testsStatus: z.string().nullable(),
    runtimeMs: z.number().nullable(),
    modelSpendUsd: z.number(),
    sandboxProvider: z.string().default("modal"),
    traceId: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  ;

export type RunRow = z.infer<typeof RunRowSchema>;

export const RunEventRowSchema = z.object({
  id: z.number(),
  runId: z.string(),
  tenantId: z.string(),
  type: z.string(),
  data: z.string().nullable(),
  seq: z.number(),
  createdAt: z.string(),
});

export type RunEventRow = z.infer<typeof RunEventRowSchema>;

export const RunDecisionEnum = z.enum(["approved", "changes_requested", "discarded"]);

export type RunDecision = z.infer<typeof RunDecisionEnum>;

export const RunApprovalSchema = z.object({
  id: z.number(),
  runId: z.string(),
  tenantId: z.string(),
  reviewerUserId: z.string().nullable(),
  reviewerApiKeyId: z.string().nullable(),
  decision: RunDecisionEnum,
  comment: z.string().nullable(),
  createdAt: z.string(),
});

export type RunApproval = z.infer<typeof RunApprovalSchema>;

export const RunDetailSchema = RunRowSchema.extend({
  events: z.array(RunEventRowSchema),
  approvals: z.array(RunApprovalSchema),
});

export type RunDetail = z.infer<typeof RunDetailSchema>;

export const CreateApprovalBodySchema = z.object({
  decision: RunDecisionEnum,
  comment: z.string().optional(),
});

export type CreateApprovalBody = z.infer<typeof CreateApprovalBodySchema>;

export const RunListSchema = z.array(RunRowSchema);
