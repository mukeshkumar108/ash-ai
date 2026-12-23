import 'server-only';

import { and, eq, gte } from 'drizzle-orm';

import { db, saveGeneration } from '@/lib/db/queries';
import { generation } from '@/lib/db/schema';
import { ownsObject, userObjectPrefix } from '@/lib/object-ownership';
import { putObject, readObjectDataUri } from '@/lib/storage';

export const STUDIO_IMAGE_MODEL = process.env.STUDIO_IMAGE_MODEL || 'meta/muse-image-2';          // $0.01 an image (23 Dec)
const DAILY = () => Number(process.env.STUDIO_DAILY_IMAGES ?? 30);
export const ASPECTS = ['1:1', '3:4', '4:3', '9:16', '16:9'];

export class StudioRefusal extends Error {}

type Stored = { url: string; pathname: string; mediaType: string };

/** One picture from words, from words plus reference pictures, or as the next version of an earlier one. */
export async function makeImage({ userId, prompt, references = [], parentId, aspect }: { userId: string; prompt: string; references?: string[]; parentId?: string; aspect?: string }) {
  const since = new Date(Date.now() - 24 * 3600_000);
  const today = await db.select({ id: generation.id }).from(generation).where(and(eq(generation.userId, userId), gte(generation.createdAt, since)));
  if (today.length >= DAILY()) throw new StudioRefusal(`That is ${DAILY()} pictures today. The studio opens again tomorrow.`);

  const parent = parentId ? (await db.select().from(generation).where(and(eq(generation.id, parentId), eq(generation.userId, userId))))[0] : undefined;
  if (parentId && !parent) throw new StudioRefusal('That picture is not there any more.');
  const parentOutput = (parent?.images as Stored[] | undefined)?.[0]?.pathname;
  const paths = [...(parentOutput ? [parentOutput] : []), ...references].slice(0, 4);
  if (!paths.every((p) => ownsObject(userId, p))) throw new StudioRefusal('One of those pictures could not be used.');
  const inputs = await Promise.all(paths.map((p) => readObjectDataUri(p)));
  if (inputs.some((i) => !i)) throw new StudioRefusal('One of those pictures could not be read.');

  const res = await fetch('https://openrouter.ai/api/v1/images', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: STUDIO_IMAGE_MODEL,
      prompt,
      resolution: '1K',
      output_format: 'jpeg',
      ...(aspect && ASPECTS.includes(aspect) ? { aspect_ratio: aspect } : {}),
      ...(inputs.length ? { input_references: inputs.map((url) => ({ type: 'image_url', image_url: { url } })) } : {}),
    }),
    signal: AbortSignal.timeout(180_000),
  });
  const body = (await res.json().catch(() => ({}))) as { data?: Array<{ b64_json?: string; media_type?: string }>; error?: { message?: string } };
  const b64 = body.data?.[0]?.b64_json;
  if (!res.ok || !b64) {
    console.warn('[studio] image failed', res.status, body.error?.message?.slice(0, 200));
    throw new StudioRefusal('The picture was not made. Try putting it another way.');
  }
  const mediaType = body.data?.[0]?.media_type || 'image/jpeg';
  const stored = await putObject(`${userObjectPrefix(userId)}studio/picture.${mediaType.includes('png') ? 'png' : 'jpg'}`, Buffer.from(b64, 'base64'), { contentType: mediaType });
  const made = {
    userId,
    modelId: STUDIO_IMAGE_MODEL,
    prompt: parent?.prompt ?? prompt,
    images: [{ url: stored.url, pathname: stored.pathname, mediaType }],
    generationIndex: parent ? parent.generationIndex + 1 : 1,
    parentGenerationId: parent?.id ?? null,
    parentOutputPathname: parentOutput ?? null,
    instruction: parent ? prompt : null,
    inputImages: references.map((pathname) => ({ pathname, mediaType: 'image/jpeg', role: 'reference' })) as never,
  };
  const [row] = await saveGeneration(made);
  return { ...made, id: row.id, createdAt: new Date().toISOString() };
}
