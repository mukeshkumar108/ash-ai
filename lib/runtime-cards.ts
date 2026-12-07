// What a Companion Runtime reply produced. The contract is companion-runtime/docs/CARDS.md:
// draw what is known here and ignore the rest.
export type Component =
  | { kind: 'choices'; prompt: string; options: string[] }
  | { kind: 'quiz'; prompt: string; options: string[]; answer: number; explain?: string }
  | { kind: 'match'; prompt: string; pairs: Array<{ left: string; right: string }> }
  | { kind: 'slider'; prompt: string; min: number; max: number; step: number; unit?: string }
  | { kind: 'chart'; title: string; type: 'bar' | 'line'; labels: string[]; values: number[]; unit?: string }
  | { kind: 'diagram'; title: string; steps: string[] };

export type RuntimeCard =
  | { type: 'image' | 'file'; artifact_id: string; name?: string }
  | { type: 'video'; job_id: string }
  | { type: 'document'; document_id: string; title?: string; version?: number }
  | { type: 'content'; content_id: string; title?: string; kind?: string; minutes?: number; media?: { mime?: string } | null }
  | { type: 'interactive'; component: Component }
  | { type: 'task'; task_id: string; title: string; when?: string; notified_by?: string[] };

export function cardsOf(metadata: unknown): RuntimeCard[] {
  const cards = (metadata as { cards?: unknown } | null | undefined)?.cards;
  return Array.isArray(cards)
    ? (cards.filter((c) => c && typeof c === 'object' && typeof (c as { type?: unknown }).type === 'string') as RuntimeCard[])
    : [];
}

/** What the person did in a card comes back as their next message. */
export const CARD_ANSWER_EVENT = 'companion:answer';
