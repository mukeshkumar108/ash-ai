'use client';

// The screen half of the Companion Runtime's cards, for any React product. A product gives it the cards, how to fetch
// their files, and what to do with an answer. Appearance comes from cards.css and its --cc-* variables.
import { createContext, useContext, useEffect, useRef, useState } from 'react';

import './cards.css';
import {
  bandOf, computeLab, format, isRight, labReport, quote, rightAnswers, scaleOf, shuffled, withUnit,
  type Component, type LabVisual, type RuntimeCard,
} from './core';

export type MediaKind = 'artifact' | 'document' | 'content' | 'video' | 'audio' | 'job';

export type CardsHost = {
  /** Where the browser fetches a card's file, through the product's own server. */
  mediaUrl: (kind: MediaKind, id: string, format?: string) => string;
  /** Send what they did as their next message. Return false if it cannot be sent right now. */
  onAnswer: (text: string) => boolean | void;
  /** Optional: keep what they do in cards on the server too, so it follows them to another device. */
  state?: {
    load: (prefix: string) => Promise<Record<string, unknown>>;
    save: (key: string, value: unknown) => void;
  };
};

type Props<K extends Component['kind']> = { c: Extract<Component, { kind: K }>; host: CardsHost; saveAs: string };

const Store = createContext<{ state?: CardsHost['state']; held: Record<string, unknown> }>({ held: {} });

/** What they have done in a card, kept in this browser (and by the product's server, if it offers that) so it is still there after a reload. */
function useSaved<T>(key: string, initial: T): [T, (value: T) => void] {
  const { state, held } = useContext(Store);
  const [value, setValue] = useState<T>(initial);
  const touched = useRef(false);
  const timer = useRef(0);
  useEffect(() => {
    try {
      const local = window.localStorage.getItem(key);
      if (local !== null) setValue(JSON.parse(local) as T);
    } catch {
      // Private browsing or full storage: the card simply starts fresh.
    }
  }, [key]);
  useEffect(() => {
    // What they did elsewhere arrives a moment later; it never overwrites something they have just done here.
    if (!touched.current && held[key] !== undefined) setValue(held[key] as T);
  }, [held, key]);
  return [
    value,
    (next: T) => {
      touched.current = true;
      setValue(next);
      try {
        window.localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // See above.
      }
      if (state) {
        window.clearTimeout(timer.current);          // a slider moves many times a second: one write when it settles
        timer.current = window.setTimeout(() => state.save(key, next), 700);
      }
    },
  ];
}

const Explain = ({ text }: { text?: string }) => (text ? <p className="cc-note">{text}</p> : null);

function Pick({ c, host, saveAs }: Props<'choices' | 'quiz' | 'predict'>) {
  const [state, save] = useSaved<{ picked: number[]; sent: boolean }>(saveAs, { picked: [], sent: false });
  const multiple = c.kind !== 'predict' && !!c.multiple;
  const quiz = c.kind === 'quiz' ? c : null;
  const submit = (picked: number[]) => {
    const words = picked.map((i) => c.options[i]).join(', ');
    const verdict = quiz ? (isRight(quiz, picked) ? ' (right)' : ' (not right)') : '';
    const text = c.kind === 'predict' ? `${quote(c.prompt)} My guess: ${words}` : `${quote(c.prompt)} I chose: ${words}${verdict}`;
    if (host.onAnswer(text) !== false) save({ picked, sent: true });
  };
  return (
    <div className="cc-card">
      <p className="cc-title">{c.prompt}</p>
      {multiple && !state.sent ? <p className="cc-hint">Choose all that apply.</p> : null}
      <div className="cc-stack">
        {c.options.map((option, index) => {
          const chosen = state.picked.includes(index);
          const right = quiz && state.sent ? rightAnswers(quiz).includes(index) : false;
          const mark = quiz && state.sent ? (right ? 'cc-good' : chosen ? 'cc-bad' : '') : chosen ? 'cc-on' : '';
          return (
            <button
              key={option}
              type="button"
              className={`cc-button ${mark}`}
              aria-pressed={chosen}
              disabled={state.sent}
              onClick={() =>
                multiple
                  ? save({ picked: chosen ? state.picked.filter((p) => p !== index) : [...state.picked, index], sent: false })
                  : submit([index])
              }
            >
              {option}
              {quiz && state.sent && right ? <span aria-label="right answer"> ✓</span> : null}
              {quiz && state.sent && chosen && !right ? <span aria-label="not right"> ✗</span> : null}
            </button>
          );
        })}
      </div>
      {multiple && !state.sent ? (
        <button type="button" className="cc-button cc-primary" disabled={!state.picked.length} onClick={() => submit(state.picked)}>
          Check
        </button>
      ) : null}
      {state.sent ? <Explain text={c.kind === 'predict' ? c.reveal : quiz?.explain} /> : null}
    </div>
  );
}

function Input({ c, host, saveAs }: Props<'input'>) {
  const [state, save] = useSaved<{ value: string; sent: boolean }>(saveAs, { value: '', sent: false });
  const number = Number(state.value.replace(/,/g, ''));
  const graded = c.answer !== undefined && state.value.trim() !== '' && Number.isFinite(number);
  const right = graded && Math.abs(number - (c.answer as number)) <= (c.tolerance ?? 0) + 1e-9;
  return (
    <form
      className="cc-card"
      onSubmit={(event) => {
        event.preventDefault();
        if (!state.value.trim()) return;
        const verdict = graded ? (right ? ' (right)' : ' (not right)') : '';
        if (host.onAnswer(`${quote(c.prompt)} My answer: ${state.value.trim()}${c.unit ? ` ${c.unit}` : ''}${verdict}`) !== false) save({ ...state, sent: true });
      }}
    >
      <label className="cc-title">
        {c.prompt}
        <span className="cc-row">
          <input
            className="cc-field"
            inputMode={c.answer !== undefined ? 'decimal' : 'text'}
            value={state.value}
            disabled={state.sent}
            onChange={(e) => save({ value: e.target.value, sent: false })}
          />
          {c.unit ? <span>{c.unit}</span> : null}
          <button type="submit" className="cc-button cc-primary" disabled={state.sent || !state.value.trim()}>
            Send
          </button>
        </span>
      </label>
      {state.sent && graded ? (
        <p className={`cc-verdict ${right ? 'cc-good' : 'cc-bad'}`}>{right ? '✓ Right' : `✗ Not quite: ${withUnit(c.answer as number, c.unit)}`}</p>
      ) : null}
      {state.sent ? <Explain text={c.explain} /> : null}
    </form>
  );
}

function Match({ c, host, saveAs }: Props<'match'>) {
  const [state, save] = useSaved<{ chosen: Record<string, string>; sent: boolean }>(saveAs, { chosen: {}, sent: false });
  const rights = shuffled(c.pairs.map((p) => p.right));
  const complete = c.pairs.every((p) => state.chosen[p.left]);
  const score = c.pairs.filter((p) => state.chosen[p.left] === p.right).length;
  return (
    <div className="cc-card">
      <p className="cc-title">{c.prompt}</p>
      <div className="cc-stack">
        {c.pairs.map((pair) => (
          <label key={pair.left} className="cc-match">
            <span>{pair.left}</span>
            <select
              className={`cc-field ${state.sent ? (state.chosen[pair.left] === pair.right ? 'cc-good' : 'cc-bad') : ''}`}
              disabled={state.sent}
              value={state.chosen[pair.left] ?? ''}
              onChange={(e) => save({ chosen: { ...state.chosen, [pair.left]: e.target.value }, sent: false })}
            >
              <option value="">Choose…</option>
              {rights.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <button
        type="button"
        className="cc-button cc-primary"
        disabled={!complete || state.sent}
        onClick={() => {
          const words = c.pairs.map((p) => `${p.left} → ${state.chosen[p.left]}${state.chosen[p.left] === p.right ? '' : ' (wrong)'}`).join('; ');
          if (host.onAnswer(`${quote(c.prompt)} ${score} of ${c.pairs.length} right: ${words}`) !== false) save({ ...state, sent: true });
        }}
      >
        Check my matches
      </button>
      {state.sent ? (
        <p className="cc-note">
          {score} of {c.pairs.length} right.
          {score < c.pairs.length ? ` Correct: ${c.pairs.map((p) => `${p.left} → ${p.right}`).join('; ')}.` : ''}
        </p>
      ) : null}
      {state.sent ? <Explain text={c.explain} /> : null}
    </div>
  );
}

function Order({ c, host, saveAs }: Props<'order'>) {
  const [state, save] = useSaved<{ order: string[]; sent: boolean }>(saveAs, { order: shuffled(c.items), sent: false });
  const right = state.order.every((item, i) => item === c.items[i]);
  const move = (index: number, by: number) => {
    const order = [...state.order];
    [order[index], order[index + by]] = [order[index + by], order[index]];
    save({ order, sent: false });
  };
  return (
    <div className="cc-card">
      <p className="cc-title">{c.prompt}</p>
      <ol className="cc-stack">
        {state.order.map((item, index) => (
          <li key={item} className={`cc-item ${state.sent ? (item === c.items[index] ? 'cc-good' : 'cc-bad') : ''}`}>
            <span className="cc-grow">{index + 1}. {item}</span>
            {state.sent ? null : (
              <span className="cc-row">
                <button type="button" className="cc-small" aria-label={`Move ${item} up`} disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
                <button type="button" className="cc-small" aria-label={`Move ${item} down`} disabled={index === state.order.length - 1} onClick={() => move(index, 1)}>↓</button>
              </span>
            )}
          </li>
        ))}
      </ol>
      <button
        type="button"
        className="cc-button cc-primary"
        disabled={state.sent}
        onClick={() => {
          if (host.onAnswer(`${quote(c.prompt)} My order: ${state.order.join(' → ')} (${right ? 'right' : 'not right'})`) !== false) save({ ...state, sent: true });
        }}
      >
        Check the order
      </button>
      {state.sent && !right ? <p className="cc-note">Correct order: {c.items.join(' → ')}.</p> : null}
      {state.sent ? <Explain text={c.explain} /> : null}
    </div>
  );
}

function Flashcards({ c, host, saveAs }: Props<'flashcards'>) {
  const [state, save] = useSaved<{ at: number; marks: Record<number, boolean>; sent: boolean }>(saveAs, { at: 0, marks: {}, sent: false });
  const [turned, setTurned] = useState(false);
  const done = state.at >= c.cards.length;
  const knew = Object.values(state.marks).filter(Boolean).length;
  const mark = (value: boolean) => {
    setTurned(false);
    save({ ...state, at: state.at + 1, marks: { ...state.marks, [state.at]: value } });
  };
  const unsure = c.cards.filter((_, i) => state.marks[i] === false).map((card) => card.front);
  return (
    <div className="cc-card">
      <p className="cc-title">{c.title}</p>
      {done ? (
        <>
          <p className="cc-note">You knew {knew} of {c.cards.length}.</p>
          <div className="cc-row">
            <button type="button" className="cc-button" onClick={() => save({ at: 0, marks: {}, sent: false })}>Go again</button>
            <button
              type="button"
              className="cc-button cc-primary"
              disabled={state.sent}
              onClick={() => {
                const still = unsure.length ? ` Still learning: ${unsure.join(', ')}.` : '';
                if (host.onAnswer(`Flashcards ${quote(c.title)}: I knew ${knew} of ${c.cards.length}.${still}`) !== false) save({ ...state, sent: true });
              }}
            >
              Tell my companion
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="cc-hint">{state.at + 1} of {c.cards.length}</p>
          <button type="button" className="cc-flash" onClick={() => setTurned(!turned)} aria-label={turned ? 'Show the question' : 'Show the answer'}>
            <span>{turned ? c.cards[state.at].back : c.cards[state.at].front}</span>
            <small>{turned ? 'answer' : 'tap to reveal'}</small>
          </button>
          {turned ? (
            <div className="cc-row">
              <button type="button" className="cc-button cc-grow" onClick={() => mark(false)}>Not yet</button>
              <button type="button" className="cc-button cc-grow cc-primary" onClick={() => mark(true)}>I knew it</button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

function Checklist({ c, host, saveAs }: Props<'checklist'>) {
  const [ticked, save] = useSaved<string[]>(saveAs, []);
  return (
    <div className="cc-card">
      <p className="cc-title">{c.title}</p>
      <progress className="cc-progress" max={c.items.length} value={ticked.length} aria-label="Done so far" />
      <div className="cc-stack">
        {c.items.map((item) => (
          <label key={item} className="cc-check">
            <input type="checkbox" checked={ticked.includes(item)} onChange={() => save(ticked.includes(item) ? ticked.filter((t) => t !== item) : [...ticked, item])} />
            <span>{item}</span>
          </label>
        ))}
      </div>
      <button
        type="button"
        className="cc-button"
        onClick={() => {
          const left = c.items.filter((i) => !ticked.includes(i));
          host.onAnswer(`${quote(c.title)}: done ${ticked.length ? ticked.join(', ') : 'nothing yet'}${left.length ? `; still to do ${left.join(', ')}` : ''}.`);
        }}
      >
        Share progress
      </button>
    </div>
  );
}

function Slider({ c, host, saveAs }: Props<'slider'>) {
  const [state, save] = useSaved<{ value: number; sent: boolean }>(saveAs, { value: (c.min + c.max) / 2, sent: false });
  return (
    <div className="cc-card">
      <p className="cc-title">{c.prompt}</p>
      <input type="range" className="cc-range" aria-label={c.prompt} min={c.min} max={c.max} step={c.step} value={state.value} disabled={state.sent}
        onChange={(e) => save({ value: Number(e.target.value), sent: false })} />
      <div className="cc-row cc-between">
        <span>{withUnit(state.value, c.unit)}</span>
        <button type="button" className="cc-button cc-primary" disabled={state.sent}
          onClick={() => {
            if (host.onAnswer(`${quote(c.prompt)} ${withUnit(state.value, c.unit)}`) !== false) save({ ...state, sent: true });
          }}>
          Send
        </button>
      </div>
    </div>
  );
}

function Chart({ c }: { c: Extract<Component, { kind: 'chart' }> }) {
  const top = Math.max(...c.values, 0);
  const bottom = Math.min(...c.values, 0);
  const span = top - bottom || 1;
  const y = (v: number) => 100 - ((v - bottom) / span) * 100;
  const x = (i: number) => ((i + 0.5) / c.values.length) * 100;
  return (
    <figure className="cc-card">
      <figcaption className="cc-title">{c.title}{c.unit ? <span className="cc-hint"> ({c.unit})</span> : null}</figcaption>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="cc-chart" role="img" aria-label={c.title}>
        {c.type === 'line' ? (
          <polyline fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" points={c.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />
        ) : (
          c.values.map((v, i) => <rect key={c.labels[i]} x={x(i) - 35 / c.values.length} width={70 / c.values.length} y={Math.min(y(v), y(0))} height={Math.abs(y(v) - y(0))} fill="currentColor" />)
        )}
      </svg>
      <ul className="cc-legend">
        {c.labels.map((label, i) => (
          <li key={label}><span>{label}</span><span>{format(c.values[i])}</span></li>
        ))}
      </ul>
    </figure>
  );
}

function Diagram({ c }: { c: Extract<Component, { kind: 'diagram' }> }) {
  return (
    <figure className="cc-card">
      <figcaption className="cc-title">{c.title}</figcaption>
      <ol className="cc-flow">
        {c.steps.map((step) => (
          <li key={step}><span>{step}</span></li>
        ))}
      </ol>
    </figure>
  );
}

function Table({ c }: { c: Extract<Component, { kind: 'table' }> }) {
  return (
    <figure className="cc-card">
      <figcaption className="cc-title">{c.title}</figcaption>
      <div className="cc-scroll">
        <table className="cc-table">
          <thead>
            <tr>{c.columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr>
          </thead>
          <tbody>
            {c.rows.map((row, r) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: rows never reorder
              <tr key={r}>
                {row.map((value, i) => (i === 0 ? <th key={c.columns[i]} scope="row">{value}</th> : <td key={c.columns[i]}>{value}</td>))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

function Timeline({ c }: { c: Extract<Component, { kind: 'timeline' }> }) {
  return (
    <figure className="cc-card">
      <figcaption className="cc-title">{c.title}</figcaption>
      <ol className="cc-timeline">
        {c.events.map((event) => (
          <li key={`${event.when}${event.what}`}>
            <strong>{event.when}</strong>
            {event.detail ? (
              <details>
                <summary>{event.what}</summary>
                <span className="cc-hint">{event.detail}</span>
              </details>
            ) : (
              <span>{event.what}</span>
            )}
          </li>
        ))}
      </ol>
    </figure>
  );
}

type Lab = Extract<Component, { kind: 'lab' }>;

function Plot({ lab, visual, settings, top }: { lab: Lab; visual: Extract<LabVisual, { type: 'plot' }>; settings: Record<string, number>; top: Record<string, number> }) {
  const input = lab.inputs.find((i) => i.id === visual.x);
  const output = lab.outputs.find((o) => o.id === visual.y);
  if (!input || !output) return null;
  const points = Array.from({ length: 61 }, (_, i) => {
    const at = input.min + ((input.max - input.min) * i) / 60;
    return [at, computeLab(lab, { ...settings, [input.id]: at })[output.id]] as const;
  }).filter(([, v]) => Number.isFinite(v));
  const high = top[output.id] || 1;
  const low = Math.min(0, ...points.map(([, v]) => v));
  const px = (v: number) => ((v - input.min) / (input.max - input.min)) * 100;
  const py = (v: number) => 100 - ((v - low) / (high - low || 1)) * 100;
  const now = computeLab(lab, settings)[output.id];
  return (
    <div className="cc-plot">
      <div className="cc-axis"><span>{output.label} (scale up to {withUnit(high, output.unit)})</span></div>
      <div className="cc-plot-area">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="cc-chart" role="img" aria-label={`${output.label} against ${input.label}`}>
          <polyline fill="none" stroke="currentColor" strokeWidth="2.5" vectorEffect="non-scaling-stroke" points={points.map(([a, v]) => `${px(a)},${py(v)}`).join(' ')} />
        </svg>
        <span className="cc-dot" style={{ left: `${px(settings[input.id])}%`, top: `${py(now)}%` }} />
      </div>
      <div className="cc-axis cc-between">
        <span>{withUnit(input.min, input.unit)}</span>
        <span>{input.label}</span>
        <span>{withUnit(input.max, input.unit)}</span>
      </div>
    </div>
  );
}

/** Ten metres of track. Starting from rest the trolley takes √(2×10/a) seconds, speeding up all the way. */
function Trolley({ acceleration }: { acceleration: number }) {
  const [running, setRunning] = useState(false);
  const moving = acceleration > 0;
  const seconds = moving ? Math.sqrt(20 / acceleration) : 0;
  useEffect(() => setRunning(false), [acceleration]);
  return (
    <div className="cc-scene">
      <div className="cc-track">
        <span className={`cc-trolley ${running ? 'cc-run' : ''}`} style={running ? { transitionDuration: `${Math.min(seconds, 20)}s` } : undefined} />
      </div>
      <div className="cc-row cc-between">
        <button type="button" className="cc-button" disabled={!moving} onClick={() => setRunning(!running)}>{running ? 'Back to the start' : 'Let go'}</button>
        <span className="cc-hint">{moving ? `10 m from rest takes ${format(seconds)} s` : 'No push, no movement'}</span>
      </div>
    </div>
  );
}

/** Water is 1000 kg/m³. A floating body sits with the fraction ρ/1000 of itself under the surface; a denser one goes to the bottom. */
function Float({ density }: { density: number }) {
  const floats = density < 1000;
  const size = Math.round(Math.min(96, Math.max(34, 46 * Math.cbrt(1000 / Math.max(density, 1)))));
  const surface = 50;
  const topOf = floats ? surface - size * (1 - density / 1000) : 150 - size;
  return (
    <div className="cc-tank" role="img" aria-label={floats ? 'The object floats' : 'The object sinks'}>
      <div className="cc-water" style={{ top: surface }} />
      <span className="cc-body" style={{ width: size, height: size, top: topOf }} />
    </div>
  );
}

function Bars({ lab, ids, values, top }: { lab: Lab; ids: string[]; values: Record<string, number>; top: Record<string, number> }) {
  const all = [...lab.inputs, ...lab.outputs];
  const scale = Math.max(...ids.map((id) => top[id] || 0)) || 1;
  return (
    <div className="cc-bars">
      {ids.map((id) => (
        <div key={id} className="cc-bar">
          <span>{all.find((v) => v.id === id)?.label ?? id}</span>
          <span className="cc-bar-track"><span style={{ width: `${Math.min(100, (Math.abs(values[id]) / scale) * 100)}%` }} /></span>
        </div>
      ))}
    </div>
  );
}

function LabCard({ c, host, saveAs }: Props<'lab'>) {
  const start = Object.fromEntries(c.inputs.map((i) => [i.id, i.value]));
  const [state, save] = useSaved<{ settings: Record<string, number>; guess?: string; moved?: boolean }>(saveAs, { settings: start });
  const values = computeLab(c, state.settings);
  const top = scaleOf(c);
  const waiting = !!c.predict && !state.guess;
  const visual = c.visual;
  return (
    <div className="cc-card">
      <p className="cc-title">{c.title}</p>
      {c.predict ? (
        <fieldset className="cc-predict">
          <legend>{c.predict.prompt}</legend>
          <div className="cc-stack">
            {c.predict.options.map((option) => (
              <button key={option} type="button" className={`cc-button ${state.guess === option ? 'cc-on' : ''}`} aria-pressed={state.guess === option} disabled={!waiting}
                onClick={() => save({ ...state, guess: option })}>
                {option}
              </button>
            ))}
          </div>
        </fieldset>
      ) : null}
      {waiting ? (
        <p className="cc-hint">Make your guess to unlock the experiment.</p>
      ) : (
        <>
          {visual?.type === 'plot' ? <Plot lab={c} visual={visual} settings={state.settings} top={top} /> : null}
          {visual?.type === 'trolley' ? <Trolley acceleration={values[visual.value]} /> : null}
          {visual?.type === 'float' ? <Float density={values[visual.value]} /> : null}
          {visual?.type === 'bars' ? <Bars lab={c} ids={visual.values} values={values} top={top} /> : null}
          <div className="cc-stack">
            {c.inputs.map((input) => (
              <label key={input.id} className="cc-control">
                <span className="cc-row cc-between"><span>{input.label}</span><strong>{withUnit(state.settings[input.id], input.unit)}</strong></span>
                <input type="range" className="cc-range" min={input.min} max={input.max} step={input.step} value={state.settings[input.id]}
                  onChange={(e) => save({ ...state, moved: true, settings: { ...state.settings, [input.id]: Number(e.target.value) } })} />
              </label>
            ))}
          </div>
          <div className="cc-readouts" aria-live="polite">
            {c.outputs.map((output) => (
              <div key={output.id} className="cc-readout">
                <span>{output.label}</span>
                <strong>{withUnit(values[output.id], output.unit)}</strong>
                {bandOf(output, values[output.id]) ? <em>{bandOf(output, values[output.id])}</em> : null}
              </div>
            ))}
          </div>
          {c.try ? <p className="cc-note"><strong>Try this:</strong> {c.try}</p> : null}
          <button type="button" className="cc-button cc-primary" onClick={() => host.onAnswer(labReport(c, state.settings, state.guess))}>
            Share what I found
          </button>
        </>
      )}
      {c.assumptions ? <p className="cc-hint">{c.assumptions}</p> : null}
      {c.checked ? null : <p className="cc-hint">Put together just now, not a checked experiment: treat the numbers as a sketch.</p>}
    </div>
  );
}

function Interactive({ component: c, host, saveAs }: { component: Component; host: CardsHost; saveAs: string }) {
  const props = { host, saveAs };
  switch (c.kind) {
    case 'choices':
    case 'quiz':
    case 'predict':
      return <Pick c={c} {...props} />;
    case 'input':
      return <Input c={c} {...props} />;
    case 'match':
      return <Match c={c} {...props} />;
    case 'order':
      return <Order c={c} {...props} />;
    case 'flashcards':
      return <Flashcards c={c} {...props} />;
    case 'checklist':
      return <Checklist c={c} {...props} />;
    case 'slider':
      return <Slider c={c} {...props} />;
    case 'chart':
      return <Chart c={c} />;
    case 'diagram':
      return <Diagram c={c} />;
    case 'table':
      return <Table c={c} />;
    case 'timeline':
      return <Timeline c={c} />;
    case 'lab':
      return <LabCard c={c} {...props} />;
    default:
      return null;
  }
}

/** A clip or a piece of music takes a while: ask until it is ready, then play it. */
function Making({ kind, jobId, host }: { kind: 'video' | 'audio'; jobId: string; host: CardsHost }) {
  const [state, setState] = useState<'making' | 'ready' | 'failed'>('making');
  const url = host.mediaUrl(kind, jobId);
  useEffect(() => {
    let stopped = false;
    let timer = 0;
    let tries = 0;
    const check = async () => {
      const res = await fetch(url).catch(() => null);
      if (stopped) return;
      if (res?.status === 200) {
        await res.body?.cancel();
        return setState('ready');
      }
      tries += 1;
      if (res?.status === 410 || res?.status === 404 || tries > 80) return setState('failed');
      timer = window.setTimeout(check, 6000);
    };
    void check();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [url]);

  // biome-ignore lint/a11y/useMediaCaption: generated media have no caption track
  if (state === 'ready') return kind === 'video' ? <video controls playsInline className="cc-media" src={url} /> : <audio controls preload="metadata" className="cc-audio" src={url} />;
  const waiting = kind === 'video' ? '🎬 Making your clip… this takes a minute or two.' : '🎵 Composing… this takes a little while.';
  const failed = kind === 'video' ? 'The clip could not be made.' : 'The music could not be made.';
  return <div className="cc-card cc-hint" role="status">{state === 'making' ? waiting : failed}</div>;
}

function Picture({ card, host }: { card: Extract<RuntimeCard, { type: 'image' | 'file' }>; host: CardsHost }) {
  const [failed, setFailed] = useState(false);
  const url = host.mediaUrl('artifact', card.artifact_id);
  if (failed) return <div className="cc-card cc-hint">The picture “{card.name}” could not be loaded.</div>;
  return (
    <figure className="cc-picture">
      <a href={url} target="_blank" rel="noreferrer">
        <img src={url} alt={card.name ?? 'Picture'} className="cc-media" onError={() => setFailed(true)} />
      </a>
      {card.credit ? (
        <figcaption className="cc-hint">
          {card.source_url?.startsWith('https://commons.wikimedia.org/') ? (
            <a href={card.source_url} target="_blank" rel="noreferrer">{card.name} · {card.credit}</a>
          ) : (
            <>{card.name} · {card.credit}</>
          )}
        </figcaption>
      ) : null}
    </figure>
  );
}

type JobState = { status: string; progress?: Array<{ did: string }>; result?: { document_id?: string; sources?: number } };

/** Work carried on in the background: what it has actually done so far, and the result when there is one. */
function Work({ card, host }: { card: Extract<RuntimeCard, { type: 'job' }>; host: CardsHost }) {
  const [job, setJob] = useState<JobState>({ status: 'queued' });
  const url = host.mediaUrl('job', card.job_id);
  useEffect(() => {
    let stopped = false;
    let timer = 0;
    let wait = 4000;
    const check = async () => {
      const res = await fetch(url).catch(() => null);
      if (stopped) return;
      const next = res?.ok ? ((await res.json()) as JobState) : null;
      if (next) setJob(next);
      if (next && ['done', 'failed', 'cancelled'].includes(next.status)) return;
      if (res?.status === 404) return setJob({ status: 'failed' });
      wait = Math.min(wait * 1.25, 30000);
      timer = window.setTimeout(check, wait);
    };
    void check();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [url]);

  const label: Record<string, string> = { queued: 'Waiting to start', running: 'Working on it', needs_input: 'Needs your answer', done: 'Ready', failed: 'Could not finish', cancelled: 'Stopped' };
  return (
    <div className="cc-card">
      <p className="cc-title">{card.title ?? 'Background work'}</p>
      <p className="cc-hint" role="status">
        {label[job.status] ?? job.status}
        {job.status === 'running' && job.progress?.length ? ` · ${job.progress[job.progress.length - 1].did}` : ''}
        {job.status === 'done' && job.result?.sources ? ` · ${job.result.sources} sources` : ''}
      </p>
      {job.status === 'done' && job.result?.document_id ? (
        <div className="cc-row">
          {(['pdf', 'docx', 'md'] as const).map((f) => (
            <a key={f} href={host.mediaUrl('document', job.result?.document_id ?? '', f)} className="cc-small cc-link">{f.toUpperCase()}</a>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Card({ card, host, saveAs }: { card: RuntimeCard; host: CardsHost; saveAs: string }) {
  switch (card.type) {
    case 'image':
      return <Picture card={card} host={host} />;
    case 'job':
      return <Work card={card} host={host} />;
    case 'video':
      return <Making kind="video" jobId={card.job_id} host={host} />;
    case 'audio':
      return (
        <div className="cc-card">
          <p className="cc-title">{card.title ?? card.name ?? 'Audio'}</p>
          {card.job_id ? (
            <Making kind="audio" jobId={card.job_id} host={host} />
          ) : (
            // biome-ignore lint/a11y/useMediaCaption: the words are in the conversation
            <audio controls preload="metadata" className="cc-audio" src={host.mediaUrl('artifact', card.artifact_id ?? '')} />
          )}
          <a className="cc-small cc-link" href={card.job_id ? host.mediaUrl('audio', card.job_id) : host.mediaUrl('artifact', card.artifact_id ?? '')} download={`${card.title ?? 'audio'}.mp3`}>Download</a>
        </div>
      );
    case 'file':
      return (
        <a href={host.mediaUrl('artifact', card.artifact_id)} className="cc-card cc-link" download>
          📄 {card.name ?? 'File'} <span className="cc-hint">· Download</span>
        </a>
      );
    case 'document':
      return (
        <div className="cc-card">
          <p className="cc-title">{card.title ?? 'Document'}</p>
          <div className="cc-row">
            {(['pdf', 'docx', 'md'] as const).map((f) => (
              <a key={f} href={host.mediaUrl('document', card.document_id, f)} className="cc-small cc-link">{f.toUpperCase()}</a>
            ))}
          </div>
        </div>
      );
    case 'content': {
      const url = host.mediaUrl('content', card.content_id);
      return (
        <div className="cc-card">
          <p className="cc-title">{card.title}</p>
          <p className="cc-hint">{card.kind}{card.minutes ? ` · ${card.minutes} min` : ''}</p>
          {card.media?.mime?.startsWith('video/') ? (
            // biome-ignore lint/a11y/useMediaCaption: library recordings have no caption track yet
            <video controls preload="none" className="cc-media" src={url} />
          ) : card.media ? (
            // biome-ignore lint/a11y/useMediaCaption: library recordings have no caption track yet
            <audio controls preload="none" className="cc-audio" src={url} />
          ) : null}
        </div>
      );
    }
    case 'task':
      return (
        <div className="cc-card">
          <p className="cc-title">⏰ {card.title}</p>
          <p className="cc-hint">{card.when}{card.notified_by?.length ? ` · ${card.notified_by.join(', ')}` : ' · shown in the app only'}</p>
        </div>
      );
    case 'interactive':
      return <Interactive component={card.component} host={host} saveAs={saveAs} />;
    default:
      return null;
  }
}

/** `id` names the message these belong to: what a person does in them is remembered under it.
 *  Pass `entries` (from `interleave`) to draw some of a message's cards between its paragraphs; `cards` draws them all. */
export function CompanionCards({ cards, entries, id, host }: { cards?: RuntimeCard[]; entries?: Array<{ card: RuntimeCard; index: number }>; id: string; host: CardsHost }) {
  const shown = entries ?? (cards ?? []).map((card, index) => ({ card, index }));
  const [held, setHeld] = useState<Record<string, unknown>>({});
  const interactive = shown.some((e) => e.card.type === 'interactive');
  useEffect(() => {
    let stopped = false;
    if (host.state && interactive) host.state.load(`cc:${id}:`).then((found) => !stopped && setHeld(found), () => undefined);
    return () => {
      stopped = true;
    };
  }, [host.state, id, interactive]);
  return (
    <Store.Provider value={{ state: host.state, held }}>
      <div className="cc-cards" data-testid="capability-cards">
        {shown.map(({ card, index }) => (
          <Card key={index} card={card} host={host} saveAs={`cc:${id}:${index}`} />
        ))}
      </div>
    </Store.Provider>
  );
}
