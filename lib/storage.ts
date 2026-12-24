import 'server-only';

import { AwsClient } from 'aws4fetch';

/**
 * Private object storage seam. Every upload/download in the app goes through
 * here so the backend is a deployment choice, not a code change.
 *
 * S3-compatible storage only (Cloudflare R2, MinIO, AWS S3):
 *     S3_ENDPOINT           e.g. https://<account>.r2.cloudflarestorage.com
 *     S3_BUCKET             bucket name
 *     S3_ACCESS_KEY_ID
 *     S3_SECRET_ACCESS_KEY
 *     S3_REGION             optional, default "auto" (R2); use the real region on AWS
 *
 * The bucket stays private. Stored URLs for the s3 driver look like
 * `s3://<bucket>/<pathname>`; the browser reads them through /api/files, and
 * model providers get short-lived presigned URLs.
 */

export type StoredObject = {
  url: string;
  pathname: string;
  contentType: string;
};

export type ReadObject = { stream: ReadableStream<Uint8Array>; contentType: string | null };

function s3Config() {
  const endpoint = process.env.S3_ENDPOINT?.trim().replace(/\/+$/, '');
  const bucket = process.env.S3_BUCKET?.trim();
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error(
      'Object storage needs S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY',
    );
  }
  const client = new AwsClient({
    accessKeyId,
    secretAccessKey,
    service: 's3',
    region: process.env.S3_REGION?.trim() || 'auto',
  });
  return { endpoint, bucket, client };
}

function s3ObjectUrl(pathname: string) {
  const { endpoint, bucket } = s3Config();
  const key = pathname.split('/').map(encodeURIComponent).join('/');
  return `${endpoint}/${bucket}/${key}`;
}

function randomSuffix() {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
}

function withSuffix(pathname: string) {
  const dot = pathname.lastIndexOf('.');
  const slash = pathname.lastIndexOf('/');
  return dot > slash + 1
    ? `${pathname.slice(0, dot)}-${randomSuffix()}${pathname.slice(dot)}`
    : `${pathname}-${randomSuffix()}`;
}

/** True for URLs this app stores privately (must be read through the server). */
export function isPrivateStoredUrl(url: string) {
  try {
    const u = new URL(url);
    return (
      u.protocol === 's3:' ||
      /^[^.]+\.private\.blob\.vercel-storage\.com$/.test(u.hostname)
    );
  } catch {
    return false;
  }
}

export async function putObject(
  pathname: string,
  body: ArrayBuffer | Buffer | Uint8Array,
  options: { contentType?: string },
): Promise<StoredObject> {
  const contentType = options.contentType || 'application/octet-stream';
  const { bucket, client } = s3Config();
  const key = withSuffix(pathname);
  // Signed first, then sent with the bytes themselves: client.fetch re-wraps the body in a Request, which can go out as a
  // stream with no length, and R2 refuses that.
  const url = s3ObjectUrl(key);
  const signed = await client.sign(url, {
    method: 'PUT',
    headers: { 'content-type': contentType },
    body: body as BodyInit,
  });
  const res = await fetch(url, { method: 'PUT', headers: signed.headers, body: body as BodyInit, cache: 'no-store' });
  if (!res.ok) throw new Error(`S3 put failed: ${res.status}`);
  return { url: `s3://${bucket}/${key}`, pathname: key, contentType };
}

export async function getObject(pathname: string): Promise<ReadObject | null> {
  const { client } = s3Config();
  const res = await client.fetch(s3ObjectUrl(pathname), { method: 'GET' });
  if (res.status !== 200 || !res.body) return null;
  return { stream: res.body, contentType: res.headers.get('content-type') };
}

export async function deleteObject(pathname: string): Promise<void> {
  const { client } = s3Config();
  const res = await client.fetch(s3ObjectUrl(pathname), { method: 'DELETE' });
  if (!res.ok && res.status !== 404) throw new Error(`S3 delete failed: ${res.status}`);
}

/** Short-lived GET URL a third party (e.g. a model provider) can fetch. */
export async function presignGetUrl(pathname: string, ttlMs: number): Promise<string> {
  const { client } = s3Config();
  const url = new URL(s3ObjectUrl(pathname));
  url.searchParams.set('X-Amz-Expires', String(Math.max(1, Math.round(ttlMs / 1000))));
  const signed = await client.sign(new Request(url, { method: 'GET' }), {
    aws: { signQuery: true },
  });
  return signed.url;
}

/** Read a private object as a base64 data URI (providers cannot fetch private URLs). */
export async function readObjectDataUri(pathname: string): Promise<string | null> {
  try {
    const result = await getObject(pathname);
    if (!result) return null;
    const bytes = Buffer.from(await new Response(result.stream).arrayBuffer());
    return `data:${result.contentType || 'image/png'};base64,${bytes.toString('base64')}`;
  } catch {
    return null;
  }
}

/** Every object under a prefix (S3 ListObjectsV2), for removing what one person stored. */
export async function listObjects(prefix: string): Promise<string[]> {
  const { endpoint, bucket, client } = s3Config();
  const keys: string[] = [];
  let next = '';
  do {
    const url = new URL(`${endpoint}/${bucket}`);
    url.searchParams.set('list-type', '2');
    url.searchParams.set('prefix', prefix);
    if (next) url.searchParams.set('continuation-token', next);
    const res = await client.fetch(url.toString(), { method: 'GET' });
    if (!res.ok) throw new Error(`S3 list failed: ${res.status}`);
    const xml = await res.text();
    const plain = (v: string) => v.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    keys.push(...[...xml.matchAll(/<Key>([^<]*)<\/Key>/g)].map((m) => plain(m[1])));
    next = plain(xml.match(/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/)?.[1] ?? '');
  } while (next);
  return keys;
}
