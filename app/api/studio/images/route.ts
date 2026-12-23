import { auth } from '@/app/(auth)/auth';
import { makeImage, StudioRefusal } from '@/lib/studio';

export const runtime = 'nodejs';
export const maxDuration = 200;

/** Make or edit a picture. The gallery is read from /api/image/list. */
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { prompt?: unknown; references?: unknown; parentId?: unknown; aspect?: unknown } | null;
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt || prompt.length > 4000) return Response.json({ error: 'Say what the picture should be.' }, { status: 400 });
  try {
    const row = await makeImage({
      userId: session.user.id,
      prompt,
      references: Array.isArray(body?.references) ? body.references.filter((r): r is string => typeof r === 'string') : [],
      parentId: typeof body?.parentId === 'string' ? body.parentId : undefined,
      aspect: typeof body?.aspect === 'string' ? body.aspect : undefined,
    });
    return Response.json({ generation: row });
  } catch (error) {
    if (error instanceof StudioRefusal) return Response.json({ error: error.message }, { status: 422 });
    console.error('[studio] failed', error);
    return Response.json({ error: 'The picture was not made.' }, { status: 502 });
  }
}
