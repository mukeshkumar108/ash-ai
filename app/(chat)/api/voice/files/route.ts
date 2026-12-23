import { z } from 'zod';

import { presignFilePartUrls } from '@/lib/blob-server';
import { voiceFileType } from '@/lib/voice-files';
import { bearerVoiceClaims } from '@/lib/voice-session';

export const runtime = 'nodejs';

const bodySchema = z.object({ urls: z.array(z.string().min(1).max(2000)).min(1).max(8) });

/**
 * Server-to-server (Voice Runtime -> BFF): pictures and documents shared during a call are stored privately; this returns a short-lived
 * link the Companion Runtime can read, only for files this caller owns (anything else comes back unsigned and is dropped).
 */
export async function POST(request: Request) {
  const claims = bearerVoiceClaims(request);
  if (!claims) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Bad request' }, { status: 400 });
  const [signed] = await presignFilePartUrls(
    [{ parts: parsed.data.urls.map((url) => ({ type: 'file', url })) }],
    claims.uid,
  );
  const files = parsed.data.urls.flatMap((url, i) => {
    const link = (signed.parts[i] as { url: string }).url;
    const type = voiceFileType(url);
    return link !== url && type ? [{ url, signed: link, ...type }] : [];
  });
  return Response.json({ files });
}
