import { z } from "zod";

export const SessionRowSchema = z
  .object({
    id: z.string(),
    organizationId: z.string(),
    createdByUserId: z.string(),
    title: z.string(),
    status: z.string().default("active"),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  ;

export type SessionRow = z.infer<typeof SessionRowSchema>;

export const CreateSessionBodySchema = z
  .object({
    title: z.string().min(1).max(200),
    repo_owner: z.string().optional(),
    repo_name: z.string().optional(),
    base_branch: z.string().default("main").optional(),
    model: z.string().optional(),
    reasoning_effort: z.enum(["low", "medium", "high", "max"]).optional(),
    environment_profile_id: z.string().optional(),
  })
  
  .refine(
    (d) => (d.repo_owner && d.repo_name) || (!d.repo_owner && !d.repo_name),
    { message: "repo_owner and repo_name must appear together" },
  );

export type CreateSessionBody = z.infer<typeof CreateSessionBodySchema>;

export const UpdateSessionBodySchema = z.object({
  title: z.string().optional(),
  status: z.string().optional(),
});

export type UpdateSessionBody = z.infer<typeof UpdateSessionBodySchema>;

export const SessionListSchema = z.array(SessionRowSchema);
