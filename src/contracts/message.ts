import { z } from "zod";

export const MessageRowSchema = z.object({
  id: z.string(),
  author_id: z.string(),
  content: z.string(),
  status: z.enum(["pending", "processing", "completed", "failed"]),
  started_at: z.number().nullable(),
  error_message: z.string().nullable(),
  created_at: z.number(),
});

export type MessageRow = z.infer<typeof MessageRowSchema>;

export const PostMessageBodySchema = z.object({
  author_id: z.string().default("sdk"),
  content: z.string().min(1),
});

export type PostMessageBody = z.infer<typeof PostMessageBodySchema>;

export const MessageListSchema = z.array(MessageRowSchema);
