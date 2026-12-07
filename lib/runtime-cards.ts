// What a Companion Runtime reply produced. The contract is companion-runtime/docs/CARDS.md.
export { cardsOf, type Component, type RuntimeCard } from './companion-cards/core';

/** What the person did in a card comes back as their next message. */
export const CARD_ANSWER_EVENT = 'companion:answer';
