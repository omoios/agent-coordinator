import { z } from "zod";

export const ErrorResponseSchema = z
  .object({
    error: z.string(),
  })
  ;

export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;

export const IdentitySchema = z
  .object({
    userId: z.string(),
    organizationId: z.string(),
  })
  ;

export type Identity = z.infer<typeof IdentitySchema>;

export const PaginationSchema = z.object({
  cursor: z.string().optional(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(500)
    .optional()
    ,
});

export type Pagination = z.infer<typeof PaginationSchema>;

export const ApiKeySchema = z
  .object({
    id: z.string(),
    key: z.string(),
    name: z.string().nullable(),
    organizationId: z.string(),
  })
  ;

export type ApiKey = z.infer<typeof ApiKeySchema>;

export const CreateApiKeyBodySchema = z.object({
  name: z.string().optional(),
  expiresIn: z.number().int().nullable().optional(),
});

export type CreateApiKeyBody = z.infer<typeof CreateApiKeyBodySchema>;

export const SessionIdParamSchema = z.object({
  id: z.string(),
});

export const MessageIdParamSchema = z.object({
  id: z.string(),
  messageId: z.string(),
});

export const SecretKeyParamSchema = z.object({
  key: z.string(),
});

export const EnvironmentIdParamSchema = z.object({
  id: z.string(),
});

export const RunIdParamSchema = z.object({
  id: z.string(),
});


