'use client';

import { useEffect, useState } from 'react';

import { CARD_ANSWER_EVENT, type Component, type RuntimeCard } from '@/lib/runtime-cards';

const answer = (text: string) =>
  window.dispatchEvent(new CustomEvent(CARD_ANSWER_EVENT, { detail: text }));

const src = (kind: string, id: string, format?: string) =>
  `/api/cards?kind=${kind}&id=${encodeURIComponent(id)}${format ? `&format=${format}` : ''}`;

const box = 'rounded-xl border bg-card text-card-foreground p-3 w-full max-w-md';
const button =
  'rounded-lg border px-3 py-2 text-left text-sm hover:bg-muted disabled:cursor-default disabled:hover:bg-transparent';
const link = 'rounded-md border px-2 py-1 text-xs hover:bg-muted';

function Choices({ component }: { component: Extract<Component, { kind: 'choices' | 'quiz' }> }) {
  const [picked, setPicked] = useState<number | null>(null);
  const quiz = component.kind === 'quiz' ? component : null;
  return (
    <div className={box}>
      <p className="mb-2 text-sm font-medium">{component.prompt}</p>
      <div className="flex flex-col gap-2">
        {component.options.map((option, index) => {
          const mark =
            picked === null || !quiz
              ? picked === index
                ? 'border-primary bg-muted'
                : ''
              : index === quiz.answer
                ? 'border-green-600 bg-green-600/10'
                : index === picked
                  ? 'border-red-600 bg-red-600/10'
                  : '';
          return (
            <button
              key={option}
              type="button"
              disabled={picked !== null}
              className={`${button} ${mark}`}
              onClick={() => {
                setPicked(index);
                answer(quiz ? `My answer: ${option}` : option);
              }}
            >
              {option}
            </button>
          );
        })}
      </div>
      {quiz && picked !== null && quiz.explain ? (
        <p className="mt-2 text-sm text-muted-foreground">{quiz.explain}</p>
      ) : null}
    </div>
  );
}

function Match({ component }: { component: Extract<Component, { kind: 'match' }> }) {
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [sent, setSent] = useState(false);
  const rights = [...component.pairs.map((p) => p.right)].sort((a, b) => a.localeCompare(b));
  const complete = component.pairs.every((p) => chosen[p.left]);
  return (
    <div className={box}>
      <p className="mb-2 text-sm font-medium">{component.prompt}</p>
      <div className="flex flex-col gap-2">
        {component.pairs.map((pair) => (
          <label key={pair.left} className="flex items-center justify-between gap-2 text-sm">
            <span>{pair.left}</span>
            <select
              className="rounded-md border bg-background p-1 text-sm"
              disabled={sent}
              value={chosen[pair.left] ?? ''}
              onChange={(e) => setChosen({ ...chosen, [pair.left]: e.target.value })}
            >
              <option value="">Choose…</option>
              {rights.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <button
        type="button"
        className={`${button} mt-2`}
        disabled={!complete || sent}
        onClick={() => {
          setSent(true);
          answer(`My matches: ${component.pairs.map((p) => `${p.left} → ${chosen[p.left]}`).join('; ')}`);
        }}
      >
        Check my matches
      </button>
    </div>
  );
}

function Slider({ component }: { component: Extract<Component, { kind: 'slider' }> }) {
  const [value, setValue] = useState((component.min + component.max) / 2);
  const [sent, setSent] = useState(false);
  const shown = `${value}${component.unit ? ` ${component.unit}` : ''}`;
  return (
    <div className={box}>
      <p className="mb-2 text-sm font-medium">{component.prompt}</p>
      <input
        type="range"
        aria-label={component.prompt}
        className="w-full"
        min={component.min}
        max={component.max}
        step={component.step}
        value={value}
        disabled={sent}
        onChange={(e) => setValue(Number(e.target.value))}
      />
      <div className="mt-1 flex items-center justify-between">
        <span className="text-sm">{shown}</span>
        <button
          type="button"
          className={button}
          disabled={sent}
          onClick={() => {
            setSent(true);
            answer(shown);
          }}
        >
          Send
        </button>
      </div>
    </div>
  );
}

function Chart({ component }: { component: Extract<Component, { kind: 'chart' }> }) {
  const { values, labels, unit } = component;
  const top = Math.max(...values, 0);
  const bottom = Math.min(...values, 0);
  const span = top - bottom || 1;
  const y = (v: number) => 100 - ((v - bottom) / span) * 100;
  const x = (i: number) => ((i + 0.5) / values.length) * 100;
  return (
    <figure className={box}>
      <figcaption className="mb-2 text-sm font-medium">
        {component.title}
        {unit ? <span className="text-muted-foreground"> ({unit})</span> : null}
      </figcaption>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-40 w-full text-primary" role="img" aria-label={component.title}>
        {component.type === 'line' ? (
          <polyline
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
            points={values.map((v, i) => `${x(i)},${y(v)}`).join(' ')}
          />
        ) : (
          values.map((v, i) => (
            <rect
              key={labels[i]}
              x={x(i) - 35 / values.length}
              width={70 / values.length}
              y={Math.min(y(v), y(0))}
              height={Math.abs(y(v) - y(0))}
              fill="currentColor"
            />
          ))
        )}
      </svg>
      <ul className="mt-2 grid grid-cols-2 gap-x-3 text-xs text-muted-foreground">
        {labels.map((label, i) => (
          <li key={label} className="flex justify-between gap-2">
            <span className="truncate">{label}</span>
            <span>{values[i].toLocaleString()}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

function Diagram({ component }: { component: Extract<Component, { kind: 'diagram' }> }) {
  return (
    <figure className={box}>
      <figcaption className="mb-2 text-sm font-medium">{component.title}</figcaption>
      <ol className="flex flex-col items-center gap-1">
        {component.steps.map((step, i) => (
          <li key={step} className="flex w-full flex-col items-center gap-1">
            <span className="w-full rounded-lg border px-3 py-2 text-center text-sm">{step}</span>
            {i < component.steps.length - 1 ? <span aria-hidden>↓</span> : null}
          </li>
        ))}
      </ol>
    </figure>
  );
}

function Interactive({ component }: { component: Component }) {
  switch (component.kind) {
    case 'choices':
    case 'quiz':
      return <Choices component={component} />;
    case 'match':
      return <Match component={component} />;
    case 'slider':
      return <Slider component={component} />;
    case 'chart':
      return <Chart component={component} />;
    case 'diagram':
      return <Diagram component={component} />;
    default:
      return null;
  }
}

/** A clip takes a minute or two: ask until it is ready, then play it. */
function Clip({ jobId }: { jobId: string }) {
  const [state, setState] = useState<'making' | 'ready' | 'failed'>('making');
  useEffect(() => {
    let stopped = false;
    let timer = 0;
    let tries = 0;
    const check = async () => {
      const res = await fetch(src('video', jobId), { method: 'GET' }).catch(() => null);
      if (stopped) return;
      if (res?.status === 200) {
        await res.body?.cancel();
        return setState('ready');
      }
      tries += 1;
      if (res?.status === 410 || res?.status === 404 || tries > 60) return setState('failed');
      timer = window.setTimeout(check, 8000);
    };
    void check();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [jobId]);

  if (state === 'ready') {
    // biome-ignore lint/a11y/useMediaCaption: generated clips have no caption track
    return <video controls playsInline className="max-h-96 w-full max-w-md rounded-xl border" src={src('video', jobId)} />;
  }
  return (
    <div className={`${box} text-sm text-muted-foreground`}>
      {state === 'making' ? '🎬 Making your clip… this takes a minute or two.' : 'The clip could not be made.'}
    </div>
  );
}

function Card({ card }: { card: RuntimeCard }) {
  switch (card.type) {
    case 'image':
      return (
        <a href={src('artifact', card.artifact_id)} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src('artifact', card.artifact_id)} alt={card.name ?? 'Generated picture'} className="max-h-96 w-auto max-w-full rounded-xl border" />
        </a>
      );
    case 'video':
      return <Clip jobId={card.job_id} />;
    case 'file':
      return (
        <a href={src('artifact', card.artifact_id)} className={`${box} block text-sm hover:bg-muted`} download>
          📄 {card.name ?? 'File'} <span className="text-muted-foreground">· Download</span>
        </a>
      );
    case 'document':
      return (
        <div className={box}>
          <p className="text-sm font-medium">{card.title ?? 'Document'}</p>
          <div className="mt-2 flex gap-2">
            {(['pdf', 'docx', 'md'] as const).map((format) => (
              <a key={format} href={src('document', card.document_id, format)} className={link}>
                {format.toUpperCase()}
              </a>
            ))}
          </div>
        </div>
      );
    case 'content':
      return (
        <div className={box}>
          <p className="text-sm font-medium">{card.title}</p>
          <p className="mb-2 text-xs text-muted-foreground">
            {card.kind}
            {card.minutes ? ` · ${card.minutes} min` : ''}
          </p>
          {card.media?.mime?.startsWith('video/') ? (
            // biome-ignore lint/a11y/useMediaCaption: library recordings have no caption track yet
            <video controls preload="none" className="w-full rounded-lg" src={src('content', card.content_id)} />
          ) : card.media ? (
            // biome-ignore lint/a11y/useMediaCaption: library recordings have no caption track yet
            <audio controls preload="none" className="w-full" src={src('content', card.content_id)} />
          ) : null}
        </div>
      );
    case 'task':
      return (
        <div className={box}>
          <p className="text-sm font-medium">⏰ {card.title}</p>
          <p className="text-xs text-muted-foreground">
            {card.when}
            {card.notified_by?.length ? ` · ${card.notified_by.join(', ')}` : ' · shown in the app only'}
          </p>
        </div>
      );
    case 'interactive':
      return <Interactive component={card.component} />;
    default:
      return null;
  }
}

export function CapabilityCards({ cards }: { cards: RuntimeCard[] }) {
  return (
    <div className="flex flex-col gap-2" data-testid="capability-cards">
      {cards.map((card, i) => (
        // Cards of one reply never reorder.
        // biome-ignore lint/suspicious/noArrayIndexKey: stable list
        <Card key={i} card={card} />
      ))}
    </div>
  );
}
