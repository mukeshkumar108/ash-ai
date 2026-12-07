'use client';

import { Fragment, type ReactNode } from 'react';

import { CompanionCards, type CardsHost } from '@/lib/companion-cards/cards';
import { interleave } from '@/lib/companion-cards/core';
import { CARD_ANSWER_EVENT, type RuntimeCard } from '@/lib/runtime-cards';

// The components are shared with other products (lib/companion-cards is a copy; edit companion-runtime/packages/companion-cards).
// This file is only Sophie's side: where files come from and what an answer does.
const host: CardsHost = {
  mediaUrl: (kind, id, format) =>
    `/api/cards?kind=${kind}&id=${encodeURIComponent(id)}${format ? `&format=${format}` : ''}`,
  state: {
    load: async (prefix) => {
      const res = await fetch(`/api/cards/state?prefix=${encodeURIComponent(prefix)}`);
      return res.ok ? ((await res.json()).state ?? {}) : {};
    },
    save: (key, value) => {
      void fetch('/api/cards/state', { method: 'PUT', body: JSON.stringify({ key, value }), keepalive: true }).catch(() => undefined);
    },
  },
  // The chat cancels the event while a reply is still coming, so the card stays open.
  onAnswer: (text) => window.dispatchEvent(new CustomEvent(CARD_ANSWER_EVENT, { detail: text, cancelable: true })),
};

export function CapabilityCards({ cards, messageId }: { cards: RuntimeCard[]; messageId: string }) {
  return <CompanionCards cards={cards} id={messageId} host={host} />;
}

/** A reply with its cards where they were made: words, then a card, then more words. */
export function ReplyWithCards({ text, cards, messageId, words }: { text: string; cards: RuntimeCard[]; messageId: string; words: (text: string) => ReactNode }) {
  return (
    <>
      {interleave(text, cards).map((segment, i) =>
        // The pieces of one finished reply never reorder.
        // biome-ignore lint/suspicious/noArrayIndexKey: stable list
        'text' in segment ? <Fragment key={i}>{words(segment.text)}</Fragment> : <CompanionCards key={i} entries={segment.cards} id={messageId} host={host} />,
      )}
    </>
  );
}
