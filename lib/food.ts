import 'server-only';

import { z } from 'zod';

import { readObjectDataUri } from '@/lib/storage';

export const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;

const amount = z.coerce.number().finite().min(0).max(10000).transform((n) => Math.round(n));
export const itemSchema = z.object({ name: z.string().min(1).max(120), portion: z.string().max(80).default(''), kcal: amount, protein: amount, carbs: amount, fat: amount });
export type FoodItem = z.infer<typeof itemSchema>;
const readingSchema = z.object({ title: z.string().min(1).max(200), meal: z.enum(MEALS), items: z.array(itemSchema).max(30) });

const number = { type: 'number' };
const schema = {
  type: 'object', additionalProperties: false, required: ['title', 'meal', 'items'],
  properties: {
    title: { type: 'string' }, meal: { type: 'string', enum: MEALS },
    items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'portion', 'kcal', 'protein', 'carbs', 'fat'], properties: { name: { type: 'string' }, portion: { type: 'string' }, kcal: number, protein: number, carbs: number, fat: number } } },
  },
};

export class NotFood extends Error {}

/** One meal from a photograph, words, or both, as estimates. Totals are never asked of the model: they are summed from the items. */
export async function readMeal({ text, photoPathname, localTime, language }: { text: string; photoPathname?: string; localTime: string; language: string }) {
  const photo = photoPathname ? await readObjectDataUri(photoPathname) : null;
  if (photoPathname && !photo) throw new Error('The photo could not be read.');
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: process.env.FOOD_MODEL || 'google/gemini-3.5-flash-lite',
      messages: [
        {
          role: 'system',
          content: `You log one meal for a food diary. List each food or drink with a short portion description and your best estimate of kcal and grams of protein, carbohydrate and fat. Use what the person wrote over what the picture suggests. No advice, no judgement. Title: a few words naming the meal. meal: from what they said, else from the local time (${localTime}). Write names in the language "${language}". If there is no food or drink at all, return an empty items list.`,
        },
        { role: 'user', content: [...(text ? [{ type: 'text', text }] : []), ...(photo ? [{ type: 'image_url', image_url: { url: photo } }] : [])] },
      ],
      response_format: { type: 'json_schema', json_schema: { name: 'meal', strict: true, schema } },
      max_tokens: 1500,
    }),
    signal: AbortSignal.timeout(60_000),
  });
  const body = (await res.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: string } }> };
  const raw = body.choices?.[0]?.message?.content;
  if (!res.ok || !raw) throw new Error(`Meal model returned ${res.status}`);
  const reading = readingSchema.parse(JSON.parse(raw));
  if (!reading.items.length) throw new NotFood();
  return reading;
}
