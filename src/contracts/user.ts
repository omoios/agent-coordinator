import { z } from "zod";

export const MeSchema = z
  .object({
    userId: z.string(),
    organizationId: z.string(),
  })
  ;

export type Me = z.infer<typeof MeSchema>;

export const UserProfileSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string().nullable(),
  image: z.string().nullable(),
  emailVerified: z.boolean().optional(),
});

export type UserProfile = z.infer<typeof UserProfileSchema>;

export const GithubStatusSchema = z.object({
  linked: z.boolean(),
  accountId: z.string().optional(),
  scope: z.string().nullable().optional(),
  expiresAt: z.string().nullable().optional(),
});

export type GithubStatus = z.infer<typeof GithubStatusSchema>;

export const GithubRepoSchema = z.object({
  id: z.number(),
  name: z.string(),
  fullName: z.string(),
  private: z.boolean(),
  htmlUrl: z.string(),
  description: z.string().nullable(),
  defaultBranch: z.string(),
  updatedAt: z.string().nullable(),
});

export type GithubRepo = z.infer<typeof GithubRepoSchema>;

export const GithubTokenSchema = z.object({
  accessToken: z.string(),
  expiresAt: z.string().nullable(),
});

export type GithubToken = z.infer<typeof GithubTokenSchema>;
