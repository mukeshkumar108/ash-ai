import 'server-only';

/** A reply read aloud on request. The model returns raw 24 kHz mono samples; a WAV header makes them playable. */
export async function speakWithOpenRouter(text: string): Promise<Buffer> {
  const words = text.replace(/```[\s\S]*?```/g, ' ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*_#`>|]/g, '').slice(0, 4000);
  const res = await fetch('https://openrouter.ai/api/v1/audio/speech', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: process.env.SPEECH_MODEL || 'google/gemini-3.8-flash-lite-tts', input: words, voice: process.env.SPEECH_VOICE || 'Aoede', response_format: 'pcm' }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`Speech model returned ${res.status}`);
  const pcm = Buffer.from(await res.arrayBuffer());
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(24000, 24);
  head.writeUInt32LE(48000, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}
