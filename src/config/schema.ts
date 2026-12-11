import { z } from 'zod';

export const InstagramAccountSchema = z.object({
  id: z.string().min(1),
  username: z.string().nullable(),
  name: z.string().nullable(),
});

export const PageSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  accessToken: z.string().min(1),
  instagram: InstagramAccountSchema.nullable(),
});

export const ConfigSchema = z.object({
  version: z.literal(1),
  appId: z.string().min(1),
  appSecret: z.string().min(1),
  user: z.object({
    id: z.string().min(1),
    name: z.string().nullable(),
    accessToken: z.string().min(1),
    /** Epoch seconds, or null when Meta reports no expiry. */
    expiresAt: z.number().int().nullable(),
  }),
  apiVersion: z.string().regex(/^v\d+\.\d+$/),
  pages: z.array(PageSchema),
  /** Page id or Instagram account id used when --account is not given. */
  defaultAccount: z.string().nullable(),
  updatedAt: z.string(),
});

export type InstagramAccount = z.infer<typeof InstagramAccountSchema>;
export type Page = z.infer<typeof PageSchema>;
export type Config = z.infer<typeof ConfigSchema>;
