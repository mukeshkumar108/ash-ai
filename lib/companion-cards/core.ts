// The card contract of the Companion Runtime (docs/CARDS.md) and the parts that need no screen:
// working out experiment formulas and wording what a person did. No dependencies.

export type LabInput = { id: string; label: string; min: number; max: number; step: number; value: number; unit?: string };
export type LabOutput = { id: string; label: string; formula: string; unit?: string; bands?: Array<{ below?: number; label: string }> };
export type LabVisual =
  | { type: 'plot'; x: string; y: string }
  | { type: 'bars'; values: string[] }
  | { type: 'trolley' | 'float'; value: string };

export type Component =
  | { kind: 'choices'; prompt: string; options: string[]; multiple?: boolean }
  | { kind: 'quiz'; prompt: string; options: string[]; answers?: number[]; answer?: number; multiple?: boolean; explain?: string }
  | { kind: 'predict'; prompt: string; options: string[]; reveal: string }
  | { kind: 'input'; prompt: string; answer?: number; tolerance?: number; unit?: string; explain?: string }
  | { kind: 'match'; prompt: string; pairs: Array<{ left: string; right: string }>; explain?: string }
  | { kind: 'order'; prompt: string; items: string[]; explain?: string }
  | { kind: 'flashcards'; title: string; cards: Array<{ front: string; back: string }> }
  | { kind: 'checklist'; title: string; items: string[] }
  | { kind: 'slider'; prompt: string; min: number; max: number; step: number; unit?: string }
  | { kind: 'chart'; title: string; type: 'bar' | 'line'; labels: string[]; values: number[]; unit?: string }
  | { kind: 'diagram'; title: string; steps: string[] }
  | { kind: 'table'; title: string; columns: string[]; rows: string[][] }
  | { kind: 'timeline'; title: string; events: Array<{ when: string; what: string; detail?: string }> }
  | {
      kind: 'lab';
      title: string;
      inputs: LabInput[];
      outputs: LabOutput[];
      visual?: LabVisual;
      predict?: { prompt: string; options: string[] };
      try?: string;
      assumptions?: string;
      /** True for the hand-checked experiments. Others were put together in the conversation and say so. */
      checked?: boolean;
    };

export type RuntimeCard = { /** How far into the reply's text this was made, if the reply had begun. */ at?: number } & (
  | { type: 'image' | 'file'; artifact_id: string; name?: string; credit?: string; source_url?: string }
  | { type: 'video'; job_id: string }
  | { type: 'job'; job_id: string; title?: string }
  | { type: 'audio'; artifact_id?: string; job_id?: string; name?: string; title?: string }
  | { type: 'document'; document_id: string; title?: string; version?: number }
  | { type: 'content'; content_id: string; title?: string; kind?: string; minutes?: number; media?: { mime?: string } | null }
  | { type: 'interactive'; component: Component }
  | { type: 'task'; task_id: string; title: string; when?: string; notified_by?: string[] });

export type Segment = { text: string } | { cards: Array<{ card: RuntimeCard; index: number }> };

/** The reply's words and its cards in reading order. A card made after the words had begun goes at the end of that paragraph;
 *  one made before any words goes after them all. `index` is the card's place in the message, which names what is saved in it. */
export function interleave(text: string, cards: RuntimeCard[]): Segment[] {
  const placed = new Map<number, Array<{ card: RuntimeCard; index: number }>>();
  cards.forEach((card, index) => {
    let at = text.length;
    if (card.at && card.at > 0 && card.at < text.length) {
      const next = text.indexOf('\n\n', Math.max(0, card.at - 2));
      if (next >= 0) at = next;
    }
    placed.set(at, [...(placed.get(at) ?? []), { card, index }]);
  });
  const out: Segment[] = [];
  let from = 0;
  for (const at of [...placed.keys()].sort((a, b) => a - b)) {
    const words = text.slice(from, at).trim();
    if (words) out.push({ text: words });
    out.push({ cards: placed.get(at) ?? [] });
    from = at;
  }
  const rest = text.slice(from).trim();
  if (rest) out.push({ text: rest });
  return out;
}

export function cardsOf(metadata: unknown): RuntimeCard[] {
  const cards = (metadata as { cards?: unknown } | null | undefined)?.cards;
  return Array.isArray(cards)
    ? (cards.filter((c) => c && typeof c === 'object' && typeof (c as { type?: unknown }).type === 'string') as RuntimeCard[])
    : [];
}

// ---------- formulas: the same grammar as companion_core/capabilities/expressions.py ----------

const ONE: Record<string, (n: number) => number> = {
  sqrt: Math.sqrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log10: Math.log10,
  sin: Math.sin, cos: Math.cos, tan: Math.tan, floor: Math.floor, ceil: Math.ceil,
};
const SEVERAL: Record<string, (...n: number[]) => number> = { min: Math.min, max: Math.max };

export function evaluate(expression: string, variables: Record<string, number>): number {
  const text = expression.trim();
  if (!text || text.length > 200 || text.includes('**')) throw new Error('not a formula');
  const tokens = text.match(/\s+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z_][A-Za-z0-9_]*|[-+*/^(),]|./g) ?? [];
  const list = tokens.filter((t) => t.trim() !== '');
  let at = 0;
  const peek = () => list[at];
  const take = (expected?: string) => {
    const token = list[at++];
    if (token === undefined || (expected && token !== expected)) throw new Error('not a formula');
    return token;
  };
  const sum = (): number => {
    let value = product();
    while (peek() === '+' || peek() === '-') value = take() === '+' ? value + product() : value - product();
    return value;
  };
  const product = (): number => {
    let value = factor();
    while (peek() === '*' || peek() === '/') value = take() === '*' ? value * factor() : value / factor();
    return value;
  };
  const factor = (): number => {
    if (peek() === '-' || peek() === '+') return take() === '-' ? -factor() : factor();
    const base = atom();
    if (peek() !== '^') return base;
    take();
    const power = factor();
    if (Math.abs(power) > 100) throw new Error('that power is too large');
    return base ** power;
  };
  const atom = (): number => {
    const token = take();
    if (token === '(') {
      const value = sum();
      take(')');
      return value;
    }
    if (/^[\d.]/.test(token)) {
      const value = Number(token);
      if (Number.isNaN(value)) throw new Error('not a formula');
      return value;
    }
    if (Object.hasOwn(ONE, token) || Object.hasOwn(SEVERAL, token)) {
      take('(');
      const args = [sum()];
      while (peek() === ',') {
        take();
        args.push(sum());
      }
      take(')');
      if (Object.hasOwn(SEVERAL, token)) {
        if (args.length < 2 || args.length > 4) throw new Error('not a formula');
        return SEVERAL[token](...args);
      }
      if (args.length !== 1) throw new Error('not a formula');
      return ONE[token](args[0]);
    }
    if (Object.hasOwn(variables, token)) return variables[token];
    if (token === 'pi') return Math.PI;
    throw new Error(`unknown name ${token}`);
  };
  const result = sum();
  if (at !== list.length || !Number.isFinite(result)) throw new Error('not a finite number');
  return result;
}

type Lab = Extract<Component, { kind: 'lab' }>;

/** Every value of an experiment (inputs and outputs) at these settings. A value that cannot be worked out is NaN. */
export function computeLab(lab: Lab, settings: Record<string, number>): Record<string, number> {
  const known: Record<string, number> = { ...settings };
  for (const output of lab.outputs) {
    try {
      known[output.id] = evaluate(output.formula, known);
    } catch {
      known[output.id] = Number.NaN;
    }
  }
  return known;
}

/** The largest size each value can reach across the corners of the sliders, so scales stay still while they play. */
export function scaleOf(lab: Lab): Record<string, number> {
  let corners: Array<Record<string, number>> = [{}];
  for (const input of lab.inputs) corners = corners.flatMap((c) => [input.min, input.value, input.max].map((v) => ({ ...c, [input.id]: v })));
  const top: Record<string, number> = {};
  for (const corner of corners) {
    for (const [id, value] of Object.entries(computeLab(lab, corner))) {
      if (Number.isFinite(value)) top[id] = Math.max(top[id] ?? 0, Math.abs(value));
    }
  }
  return top;
}

export const bandOf = (output: LabOutput, value: number) => output.bands?.find((b) => b.below === undefined || value < b.below)?.label;

export const format = (value: number) => (Number.isFinite(value) ? Number(value.toPrecision(4)).toLocaleString('en-GB', { maximumFractionDigits: 3 }) : '–');

export const withUnit = (value: number, unit?: string) => `${format(value)}${unit ? ` ${unit}` : ''}`;

// ---------- what they did, as their next message ----------

export const quote = (text: string) => `“${text.length > 140 ? `${text.slice(0, 139)}…` : text}”`;

export const rightAnswers = (quiz: Extract<Component, { kind: 'quiz' }>) => quiz.answers ?? (quiz.answer === undefined ? [] : [quiz.answer]);

export function isRight(quiz: Extract<Component, { kind: 'quiz' }>, picked: number[]) {
  const right = rightAnswers(quiz);
  return picked.length === right.length && picked.every((p) => right.includes(p));
}

export function labReport(lab: Lab, settings: Record<string, number>, guess?: string) {
  const all = computeLab(lab, settings);
  const set = lab.inputs.map((i) => `${i.label} ${withUnit(settings[i.id], i.unit)}`).join(', ');
  const got = lab.outputs.map((o) => `${o.label} ${withUnit(all[o.id], o.unit)}${bandOf(o, all[o.id]) ? ` (${bandOf(o, all[o.id])})` : ''}`).join(', ');
  return `In ${quote(lab.title)} I set ${set} and got ${got}.${guess ? ` Before trying, I predicted: ${guess}.` : ''}`;
}

/** A steady, repeatable shuffle: the same card looks the same after a reload and is never already in the right order. */
export function shuffled<T extends string>(items: T[]): T[] {
  const hash = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7);
  const out = [...items].sort((a, b) => hash(a) - hash(b));
  return out.every((item, i) => item === items[i]) ? [...out.slice(1), out[0]] : out;
}
