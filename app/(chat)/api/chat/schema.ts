import { z } from 'zod';
import { transcriptReliabilitySchema } from '@/lib/transcript-reliability';

const textPartSchema = z.object({
  type: z.enum(['text']),
  text: z.string().min(1).max(100_000),
});

const filePartSchema = z.object({
  type: z.enum(['file']),
  // Must match the Companion Runtime's FilePart: the Runtime keeps the original and reads it.
  mediaType: z.enum([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/heic',
    'image/heif',
    'application/pdf',
    'text/plain',
    'text/markdown',
    'text/csv',
    'text/html',
    'application/json',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'audio/mpeg',
    'audio/mp4',
    'audio/wav',
    'audio/x-wav',
    'audio/flac',
    'video/mp4',
    'video/webm',
    'video/quicktime',
  ]),
  name: z.string().min(1).max(100),
  url: z.string().url(),
});

const transcriptReliabilityPartSchema = z.object({
  type: z.literal('data-transcriptReliability'),
  data: transcriptReliabilitySchema,
});

const partSchema = z.union([
  textPartSchema,
  filePartSchema,
  transcriptReliabilityPartSchema,
]);

export const postRequestBodySchema = z.object({
  id: z.string().uuid(),
  message: z.object({
    id: z.string().uuid(),
    role: z.enum(['user']),
    parts: z.array(partSchema),
  }),
  selectedChatModel: z.string(),
  developerModelOverride: z.string().min(1).max(200).optional(),
  sessionModeAction: z
    .enum(['start_session_one', 'start_invited_discovery', 'stop'])
    .optional(),
  targetedSceneSlots: z.array(z.string().min(1).max(160)).max(3).optional(),
  selectedVisibilityType: z.enum(['public', 'private']),
});

export type PostRequestBody = z.infer<typeof postRequestBodySchema>;
