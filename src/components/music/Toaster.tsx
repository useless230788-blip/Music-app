import React, { useEffect, useRef, useState } from 'react';
import { NOTICE_EVENT, notify, type NoticeKind } from '@/lib/music/notify';

interface Notice {
  id: number;
  message: string;
  kind: NoticeKind;
}

/**
 * Single, unobtrusive status message ("Couldn't play X - skipping", "You're
 * offline", ...). Newer messages replace older ones; auto-dismisses.
 */
export const Toaster: React.FC = () => {
  const [notice, setNotice] = useState<Notice | null>(null);
  const timer = useRef<number | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const show = (message: string, kind: NoticeKind) => {
      if (timer.current) window.clearTimeout(timer.current);
      setNotice({ id: ++seq.current, message, kind });
      timer.current = window.setTimeout(() => setNotice(null), kind === 'error' ? 5000 : 3500);
    };
    const onNotice = (e: Event) => {
      const d = (e as CustomEvent<{ message: string; kind: NoticeKind }>).detail;
      if (d?.message) show(d.message, d.kind || 'info');
    };
    const onOffline = () => notify("You're offline. Playback and search will resume when you're back online.", 'error');
    const onOnline = () => notify("You're back online.", 'info');
    window.addEventListener(NOTICE_EVENT, onNotice);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener(NOTICE_EVENT, onNotice);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, []);

  if (!notice) return null;
  return (
    <div
      key={notice.id}
      role="status"
      aria-live="polite"
      className="fixed left-1/2 -translate-x-1/2 z-[70] bottom-[calc(5.5rem+env(safe-area-inset-bottom))] md:bottom-8 w-[min(92vw,420px)] px-4 py-3 rounded-2xl border border-white/10 bg-[#0b0d12]/95 backdrop-blur-md shadow-2xl text-sm text-white/90 flex items-start gap-3"
    >
      <span
        aria-hidden="true"
        className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${notice.kind === 'error' ? 'bg-rose-400' : 'bg-[#8dbbff]'}`}
      />
      <span className="min-w-0 flex-1 break-words">{notice.message}</span>
      <button onClick={() => setNotice(null)} aria-label="Dismiss" className="shrink-0 text-white/50 hover:text-white">
        ✕
      </button>
    </div>
  );
};
