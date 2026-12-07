'use client';

import { CompanionCards, type CardsHost } from '@/lib/companion-cards/cards';
import { CARD_ANSWER_EVENT, type RuntimeCard } from '@/lib/runtime-cards';

// The components are shared with other products (lib/companion-cards is a copy; edit companion-runtime/packages/companion-cards).
// This file is only Sophie's side: where files come from and what an answer does.
const host: CardsHost = {
  mediaUrl: (kind, id, format) =>
    `/api/cards?kind=${kind}&id=${encodeURIComponent(id)}${format ? `&format=${format}` : ''}`,
  // The chat cancels the event while a reply is still coming, so the card stays open.
  onAnswer: (text) => window.dispatchEvent(new CustomEvent(CARD_ANSWER_EVENT, { detail: text, cancelable: true })),
};

export function CapabilityCards({ cards, messageId }: { cards: RuntimeCard[]; messageId: string }) {
  return <CompanionCards cards={cards} id={messageId} host={host} />;
}
