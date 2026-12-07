'use client';

import { useEffect, useState } from 'react';

const toBytes = (base64: string) => {
  const padded = base64.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64.length / 4) * 4, '=');
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
};

/** Turns on reminders on this device. Says plainly when nothing can reach them. */
export function NotificationToggle() {
  const [state, setState] = useState<'checking' | 'unsupported' | 'off' | 'on' | 'blocked' | 'failed'>('checking');
  const [key, setKey] = useState('');

  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setState('unsupported');
      return;
    }
    (async () => {
      const res = await fetch('/api/notifications').catch(() => null);
      if (!res?.ok) return setState('failed');
      const data = await res.json();
      setKey(data.public_key ?? '');
      const registration = await navigator.serviceWorker.getRegistration('/sw.js');
      const subscribed = await registration?.pushManager.getSubscription();
      setState(!data.public_key ? 'failed' : Notification.permission === 'denied' ? 'blocked' : subscribed ? 'on' : 'off');
    })();
  }, []);

  const enable = async () => {
    try {
      if ((await Notification.requestPermission()) !== 'granted') return setState('blocked');
      await navigator.serviceWorker.register('/sw.js');
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(key) });
      const res = await fetch('/api/notifications', { method: 'POST', body: JSON.stringify(subscription) });
      const data = res.ok ? await res.json() : null;
      setState(data?.status === 'accepted' ? 'on' : 'failed');
    } catch {
      setState('failed');
    }
  };

  const text = {
    checking: 'Checking notifications…',
    unsupported: 'This browser cannot show reminders. On iPhone, add Sophie to your Home Screen first.',
    off: 'Reminders only appear when you open the app.',
    on: 'Reminders will be sent to this device.',
    blocked: 'Notifications are blocked for this site in your browser settings.',
    failed: 'Notifications could not be set up on this device.',
  }[state];

  return (
    <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 px-4 py-2 text-sm text-muted-foreground">
      <span>{text}</span>
      {state === 'off' || state === 'failed' ? (
        <button type="button" onClick={enable} className="shrink-0 rounded-md border px-3 py-1 text-foreground hover:bg-muted">
          Turn on
        </button>
      ) : null}
    </div>
  );
}
