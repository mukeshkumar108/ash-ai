import 'server-only';

// Room for a long, thought-through answer: ten minutes of 16 kHz speech is about 19 MB.
export const MAX_VOICE_BYTES = 25 * 1024 * 1024;
export const MAX_VOICE_DURATION_MS = 10 * 60 * 1000;
export const DEFAULT_ELEVENLABS_VOICE_ID = 'YY7fzZmDizFQQv8XPAIY';

export const ACCEPTED_VOICE_TYPES = new Set([
  'audio/aac',
  'audio/flac',
  'audio/m4a',
  'audio/mp4',
  'audio/mpeg',
  'audio/ogg',
  'audio/opus',
  'audio/wav',
  'audio/vnd.wave', // what an iPhone calls a .wav file
  'audio/wave',
  'audio/x-wav',
  'audio/webm',
  'audio/x-m4a',
  'video/mp4',
  'video/webm',
]);

export class VoiceProviderError extends Error {}

export function validateVoiceUpload(file: Blob, durationMs: number) {
  if (file.size === 0) return 'The recording is empty.';
  if (file.size > MAX_VOICE_BYTES)
    return 'Voice notes must be 25MB or smaller.';
  const mediaType = file.type.toLowerCase().split(';', 1)[0].trim();
  if (!ACCEPTED_VOICE_TYPES.has(mediaType)) {
    return 'Unsupported audio format.';
  }
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return 'A valid recording duration is required.';
  }
  if (durationMs > MAX_VOICE_DURATION_MS) {
    return 'Voice notes must be 10 minutes or shorter.';
  }
  return null;
}

/** A long recording takes longer to write down: a tenth of its length on top of the usual wait. */
export const transcriptionTimeoutMs = (durationMs: number) => 12_000 + Math.round(Math.min(durationMs, MAX_VOICE_DURATION_MS) / 10);

export async function transcribeWithLemonFox({
  file,
  apiKey,
  fetchImpl = fetch,
  timeoutMs = Number(process.env.LEMONFOX_TRANSCRIPTION_TIMEOUT_MS ?? 12_000),
}: {
  file: Blob;
  apiKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}) {
  const body = new FormData();
  body.append('file', file, 'voice-note');
  body.append('response_format', 'json');

  const response = await fetchImpl(
    'https://api.lemonfox.ai/v1/audio/transcriptions',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    },
  );
  if (!response.ok) throw new VoiceProviderError('Transcription failed.');
  const payload = (await response.json()) as { text?: unknown };
  const transcript =
    typeof payload.text === 'string' ? payload.text.trim() : '';
  if (!transcript) throw new VoiceProviderError('No speech was detected.');
  return transcript;
}

export async function transcribeWithElevenLabs({
  file,
  apiKey,
  fetchImpl = fetch,
  timeoutMs = Number(process.env.ELEVENLABS_TRANSCRIPTION_TIMEOUT_MS ?? 12_000),
}: {
  file: Blob;
  apiKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}) {
  const body = new FormData();
  body.append('file', file, 'voice-note');
  body.append('model_id', 'scribe_v2');
  body.append('tag_audio_events', 'false');
  body.append('diarize', 'false');

  const response = await fetchImpl(
    'https://api.elevenlabs.io/v1/speech-to-text',
    {
      method: 'POST',
      headers: { 'xi-api-key': apiKey },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    },
  );
  if (!response.ok) throw new VoiceProviderError('Transcription failed.');
  const payload = (await response.json()) as { text?: unknown };
  const transcript =
    typeof payload.text === 'string' ? payload.text.trim() : '';
  if (!transcript) throw new VoiceProviderError('No speech was detected.');
  return transcript;
}

export function textForSpeech(markdown: string) {
  return markdown
    .replace(/```[\s\S]*?```/g, (block) =>
      block.replace(/```[^\n]*\n?|```/g, ''),
    )
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+] |\d+[.)] )\s*/gm, '')
    .replace(/[*_~`]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function synthesizeWithElevenLabs({
  text,
  apiKey,
  voiceId,
  fetchImpl = fetch,
}: {
  text: string;
  apiKey: string;
  voiceId: string;
  fetchImpl?: typeof fetch;
}) {
  const spokenText = textForSpeech(text);
  if (!spokenText) throw new VoiceProviderError('There is no text to speak.');
  const response = await fetchImpl(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
    {
      method: 'POST',
      headers: {
        Accept: 'audio/mpeg',
        'Content-Type': 'application/json',
        'xi-api-key': apiKey,
      },
      body: JSON.stringify({
        text: spokenText,
        model_id: 'eleven_multilingual_v2',
      }),
    },
  );
  if (!response.ok) throw new VoiceProviderError('Speech generation failed.');
  return { audio: await response.arrayBuffer(), spokenText };
}
