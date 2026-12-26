import { z } from "zod";
import { isAllowedPushEndpoint } from "@/lib/push/endpoint";
import { parseIpRanges } from "@/lib/ip-ranges";

// Utility functions for input sanitization
export function removeControlCharacters(input: string): string {
  return input.replace(/[\u202E\u202D\u202C\u200E\u200F\u200B\u200C\u200D]/g, "");
}

// Custom Zod transformers
const sanitizedString = z.string().transform(removeControlCharacters);

const trimmedString = z.string().transform((s) => s.trim());

const sanitizedTrimmedString = z
  .string()
  .transform((s) => removeControlCharacters(s).trim());

// Board ID: alphanumeric and hyphens only
const boardIdSchema = z
  .string()
  .min(1)
  .max(50)
  .regex(/^[a-zA-Z0-9-]+$/, "Board ID must contain only letters, numbers, and hyphens")
  .transform(removeControlCharacters);

// Username: max 60 chars, trim whitespace, remove control chars
const usernameSchema = z
  .string()
  .max(60)
  .transform((s) => removeControlCharacters(s).trim())
  .optional();

// Content: max 20000 chars, remove control chars
const contentSchema = z
  .string()
  .min(1)
  .max(20000)
  .transform(removeControlCharacters);

// Attachment: URL format validation
const attachmentSchema = z
  .string()
  .url("Invalid attachment URL")
  .transform(removeControlCharacters)
  .optional();

// Board schemas
export const createBoardSchema = z.object({
  id: boardIdSchema,
  name: sanitizedTrimmedString.pipe(z.string().min(1).max(100)),
  defaultUsername: sanitizedTrimmedString.pipe(z.string().min(1).max(60)).default("noname"),
  maxResponsesPerThread: z.number().int().positive().optional(),
  blockForeignIp: z.boolean().optional(),
  blockIpRanges: z.boolean().optional(),
  verifiedOnly: z.boolean().optional(),
  writeLocked: z.boolean().optional(),
  responsesPerPage: z.number().int().positive().optional(),
  showUserCount: z.boolean().optional(),
  threadsPerPage: z.number().int().positive().optional(),
});

export const updateBoardSchema = z.object({
  name: sanitizedTrimmedString.pipe(z.string().min(1).max(100)).optional(),
  defaultUsername: sanitizedTrimmedString.pipe(z.string().min(1).max(60)).optional(),
  deleted: z.boolean().optional(),
  maxResponsesPerThread: z.number().int().positive().optional(),
  blockForeignIp: z.boolean().optional(),
  blockIpRanges: z.boolean().optional(),
  verifiedOnly: z.boolean().optional(),
  writeLocked: z.boolean().optional(),
  responsesPerPage: z.number().int().positive().optional(),
  showUserCount: z.boolean().optional(),
  threadsPerPage: z.number().int().positive().optional(),
  uploadMaxSize: z.number().int().positive().optional(),
  uploadMimeTypes: trimmedString.pipe(z.string().max(500)).optional(),
});

export const configBoardSchema = z.object({
  defaultUsername: sanitizedTrimmedString.pipe(z.string().min(1).max(60)).optional(),
  maxResponsesPerThread: z.number().int().positive().optional(),
  blockForeignIp: z.boolean().optional(),
  blockIpRanges: z.boolean().optional(),
  verifiedOnly: z.boolean().optional(),
  writeLocked: z.boolean().optional(),
  responsesPerPage: z.number().int().positive().optional(),
  showUserCount: z.boolean().optional(),
  threadsPerPage: z.number().int().positive().optional(),
});

// Thread schemas
export const createThreadSchema = z.object({
  title: sanitizedTrimmedString.pipe(z.string().min(1).max(50)),
  password: z.string().min(1).max(256),
  username: usernameSchema,
});

export const updateThreadSchema = z.object({
  title: sanitizedTrimmedString.pipe(z.string().min(1).max(50)).optional(),
  ended: z.boolean().optional(),
  top: z.boolean().optional(),
  deleted: z.boolean().optional(),
});

// Response schemas
export const createResponseSchema = z.object({
  username: usernameSchema,
  content: contentSchema,
  attachment: attachmentSchema,
  noup: z.boolean().optional(),
  anonId: z.string().uuid().optional(),
});

export const updateResponseSchema = z.object({
  content: contentSchema.optional(),
  attachment: attachmentSchema,
  visible: z.boolean().optional(),
  deleted: z.boolean().optional(),
  password: z.string().max(256).optional(),
});

export const deleteResponseSchema = z.object({
  password: z.string().max(256).optional(),
});

// One request for a whole selection (a thread holds at most a few thousand responses)
const bulkIdsSchema = z.array(z.string().min(1).max(64)).min(1).max(10000);

export const bulkResponseVisibilitySchema = z.object({
  ids: bulkIdsSchema,
  visible: z.boolean(),
  password: z.string().max(256).optional(),
});

export const bulkDeleteBansSchema = z.object({
  banIds: bulkIdsSchema,
});

// Notice schemas
export const createNoticeSchema = z.object({
  title: sanitizedTrimmedString.pipe(z.string().min(1).max(200)),
  content: contentSchema,
  pinned: z.boolean().optional(),
});

export const updateNoticeSchema = z.object({
  title: sanitizedTrimmedString.pipe(z.string().min(1).max(200)).optional(),
  content: contentSchema.optional(),
  pinned: z.boolean().optional(),
  deleted: z.boolean().optional(),
});

// Type exports
export type CreateBoardInput = z.infer<typeof createBoardSchema>;
export type UpdateBoardInput = z.infer<typeof updateBoardSchema>;
export type ConfigBoardInput = z.infer<typeof configBoardSchema>;
export type CreateThreadInput = z.infer<typeof createThreadSchema>;
export type UpdateThreadInput = z.infer<typeof updateThreadSchema>;
export type CreateResponseInput = z.infer<typeof createResponseSchema>;
export type UpdateResponseInput = z.infer<typeof updateResponseSchema>;
export type DeleteResponseInput = z.infer<typeof deleteResponseSchema>;
export type CreateNoticeInput = z.infer<typeof createNoticeSchema>;
export type UpdateNoticeInput = z.infer<typeof updateNoticeSchema>;

// Settings schemas
const customLinkSchema = z.object({
  id: z.string().min(1),
  label: sanitizedTrimmedString.pipe(z.string().min(1).max(50)),
  url: z.string().url(),
});

// Blocked IP ranges: one IP or CIDR per line. Bad lines are refused by line
// number so a typo cannot silently leave a range unblocked.
const blockedIpRangesSchema = z
  .string()
  .max(20000)
  .superRefine((text, ctx) => {
    const { invalidLines } = parseIpRanges(text);
    if (invalidLines.length > 0) {
      ctx.addIssue({
        code: "custom",
        message: `INVALID_IP_RANGES:${invalidLines.join(",")}`,
      });
    }
  });

export const updateSettingsSchema = z.object({
  siteTitle: z.string().min(1).max(100).optional(),
  siteDescription: z.string().max(500).optional().nullable(),
  countryCode: z.string().length(2).toUpperCase().optional(),
  blockedIpRanges: blockedIpRangesSchema.optional(),
  homepageContent: z.string().max(50000).optional().nullable(),
  customLinks: z.array(customLinkSchema).max(20).optional(),
  indexCustomHtml: z.string().max(50000).optional().nullable(),
  threadCustomHtml: z.string().max(50000).optional().nullable(),
  robotsTxt: z.string().max(50000).optional().nullable(),
  tripcodeSalt: z.string().max(100).optional().nullable(),
  gaTrackingId: z.string().max(50).optional().nullable(),
  realtimeProvider: z.enum(["ably", "ws"]).optional().nullable(),
  realtimeApiKey: z.string().max(200).optional().nullable(),
  realtimeWsUrl: z.string().max(200).optional().nullable(),
  realtimeWsApiUrl: z.string().max(200).optional().nullable(),
  realtimeWsApiKey: z.string().max(200).optional().nullable(),
  realtimeWsTokenSecret: z.string().max(200).optional().nullable(),
  storageProvider: z.enum(["supabase", "s3"]).optional().nullable(),
  storageUrl: z.string().url().max(200).optional().nullable(),
  storageSecret: z.string().max(500).optional().nullable(),
  storageBucket: z.string().max(100).optional().nullable(),
  s3Region: z.string().max(30).optional().nullable(),
  s3Endpoint: z.string().url().max(200).optional().nullable(),
  s3AccessKeyId: z.string().max(200).optional().nullable(),
  s3SecretAccessKey: z.string().max(500).optional().nullable(),
  s3Bucket: z.string().max(100).optional().nullable(),
  s3PublicUrl: z.string().url().max(200).optional().nullable(),
  archiveBaseUrl: z.string().url().max(500).optional().nullable(),
  archiveBoards: z.array(z.object({ id: z.string(), name: z.string() })).optional().nullable(),
  archiveRedirect: z.boolean().optional(),
  pushWatchLimit: z.number().int().min(0).max(100).optional(),
  pushCooldownSeconds: z.number().int().min(0).max(86400).optional(),
  vapidSubject: z.string().max(200).regex(/^(mailto:|https:)/).optional().nullable(),
});

export const watchThreadSchema = z.object({
  threadId: z.number().int().positive(),
});

export const toggleEnabledSchema = z.object({
  enabled: z.boolean(),
});

export const pushSettingsSchema = z.object({
  pushEnabled: z.boolean(),
});

export const viewingSchema = z.object({
  viewing: z.boolean(),
});

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().url().max(2000).refine(isAllowedPushEndpoint, "Unsupported push endpoint"),
  keys: z.object({
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(100),
  }),
  locale: z.enum(["ko", "en", "ja"]).nullable(),
});

export const pushUnsubscribeSchema = z.object({
  endpoint: z.string().url().max(2000),
});

export type CustomLinkInput = z.infer<typeof customLinkSchema>;
export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;
