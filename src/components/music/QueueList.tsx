import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { GripVertical, Trash2 } from 'lucide-react';
import type { Song } from '@/lib/music/types';
import { Marquee } from './Marquee';

interface Props {
  queue: Song[];
  queueIndex: number;
  isPlaying: boolean;
  onPlay: (index: number) => void;
  onRemove: (index: number) => void;
  onMove: (from: number, to: number) => void;
  formatTime: (secs: number) => string;
  before?: ReactNode;
  after?: ReactNode;
}

const FALLBACK_IMG = 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=100&auto=format&fit=crop&q=80';
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Queue rows with:
 *  - drag-to-reorder (touch + mouse) via the grip handle,
 *  - swipe-left-to-remove (touch + mouse) with a "Remove" reveal underneath,
 *  - keyboard: arrows on the handle move a row, Delete/Backspace on a row removes it.
 * The playing song is pinned: it can't be swiped, moved or removed, and upcoming
 * songs can't be dropped above it.
 */
export const QueueList: React.FC<Props> = ({
  queue,
  queueIndex,
  isPlaying,
  onPlay,
  onRemove,
  onMove,
  formatTime,
  before,
  after,
}) => {
  const listRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const st = useRef({
    from: -1,
    to: -1,
    startY: 0,
    startScroll: 0,
    pointerY: 0,
    rowH: 60,
    el: null as HTMLElement | null,
    raf: 0,
  });

  const minIdx = queueIndex + 1;
  const maxIdx = queue.length - 1;

  const apply = () => {
    const s = st.current;
    const list = listRef.current;
    if (!list || s.from < 0) return;
    const dy = s.pointerY - s.startY + (list.scrollTop - s.startScroll);
    if (s.el) s.el.style.transform = `translateY(${dy}px)`;
    const to = clamp(Math.round(s.from + dy / s.rowH), minIdx, maxIdx);
    s.to = to;
    setDrag((d) => (d && d.to === to ? d : { from: s.from, to }));
  };

  const loop = () => {
    const s = st.current;
    const list = listRef.current;
    if (!list || s.from < 0) return;
    const r = list.getBoundingClientRect();
    const edge = 56;
    if (s.pointerY < r.top + edge) list.scrollTop -= Math.ceil((r.top + edge - s.pointerY) / 6);
    else if (s.pointerY > r.bottom - edge) list.scrollTop += Math.ceil((s.pointerY - (r.bottom - edge)) / 6);
    apply();
    s.raf = requestAnimationFrame(loop);
  };

  const endDrag = (commit: boolean) => {
    const s = st.current;
    if (s.from < 0) return;
    cancelAnimationFrame(s.raf);
    if (s.el) s.el.style.transform = '';
    const { from, to } = s;
    s.from = -1;
    s.el = null;
    setDrag(null);
    if (commit && to !== from && to >= 0) onMove(from, to);
  };

  useEffect(() => () => cancelAnimationFrame(st.current.raf), []);

  const onHandleDown = (e: React.PointerEvent<HTMLButtonElement>, idx: number) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const row = e.currentTarget.closest('.ep-row') as HTMLElement | null;
    const list = listRef.current;
    if (!row || !list) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const gap = parseFloat(getComputedStyle(list).rowGap) || 0;
    st.current = {
      from: idx,
      to: idx,
      startY: e.clientY,
      startScroll: list.scrollTop,
      pointerY: e.clientY,
      rowH: row.offsetHeight + gap,
      el: row,
      raf: requestAnimationFrame(loop),
    };
    setDrag({ from: idx, to: idx });
  };

  const onHandleMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (st.current.from < 0) return;
    st.current.pointerY = e.clientY;
    apply();
  };

  // ---- swipe left to remove ------------------------------------------------
  const sw = useRef({
    id: -1,
    idx: -1,
    x0: 0,
    y0: 0,
    t0: 0,
    dx: 0,
    lock: '' as '' | 'h' | 'v',
    row: null as HTMLElement | null,
    body: null as HTMLElement | null,
    swiped: false,
  });
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  const snapBack = () => {
    const s = sw.current;
    if (s.body) {
      s.body.style.transition = 'transform 240ms cubic-bezier(0.2,0.7,0.2,1)';
      s.body.style.transform = '';
    }
    s.row?.style.setProperty('--ep-reveal', '0');
  };

  const onRowDown = (e: React.PointerEvent<HTMLDivElement>, idx: number) => {
    if (idx <= queueIndex) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const row = e.currentTarget.closest('.ep-row') as HTMLElement | null;
    sw.current = {
      id: e.pointerId,
      idx,
      x0: e.clientX,
      y0: e.clientY,
      t0: performance.now(),
      dx: 0,
      lock: '',
      row,
      body: e.currentTarget,
      swiped: false,
    };
  };

  const onRowMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = sw.current;
    if (s.id !== e.pointerId || !s.body) return;
    const dx = e.clientX - s.x0;
    const dy = e.clientY - s.y0;
    if (!s.lock && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      s.lock = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'h' : 'v';
      if (s.lock === 'h') e.currentTarget.setPointerCapture(e.pointerId);
    }
    if (s.lock !== 'h') return;
    s.dx = dx;
    s.swiped = true;
    const x = dx < 0 ? dx : Math.min(24, dx * 0.15); // light rubber-band to the right
    s.body.style.transition = 'none';
    s.body.style.transform = `translateX(${x}px)`;
    s.row?.style.setProperty('--ep-reveal', String(clamp(-x / 96, 0, 1)));
  };

  const finishSwipe = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const s = sw.current;
    if (s.id !== e.pointerId) return;
    s.id = -1;
    if (s.lock !== 'h' || !s.row || !s.body) return;
    const dt = Math.max(1, performance.now() - s.t0);
    const velocity = s.dx / dt; // px/ms
    const width = s.row.offsetWidth;
    const commit = !cancelled && (s.dx < -Math.min(120, width * 0.34) || (velocity < -0.6 && s.dx < -40));
    if (!commit) {
      snapBack();
      return;
    }
    const { row, body, idx } = s;
    body.style.transition = 'transform 200ms ease-in';
    body.style.transform = 'translateX(-105%)';
    row.style.setProperty('--ep-reveal', '1');
    timers.current.push(
      window.setTimeout(() => {
        // collapse the gap, then really remove the song
        const h = row.offsetHeight;
        row.style.height = `${h}px`;
        row.style.overflow = 'hidden';
        void row.offsetHeight;
        row.style.transition = 'height 180ms ease, opacity 180ms ease';
        row.style.height = '0px';
        row.style.minHeight = '0px';
        row.style.opacity = '0';
        timers.current.push(window.setTimeout(() => onRemove(idx), 190));
      }, 200),
    );
  };

  // The click that follows a swipe must not start playback of that row.
  const onRowClickCapture = (e: React.MouseEvent) => {
    if (sw.current.swiped) {
      e.stopPropagation();
      e.preventDefault();
      sw.current.swiped = false;
    }
  };

  const shiftFor = (k: number): number => {
    if (!drag) return 0;
    const { from, to } = drag;
    const h = st.current.rowH;
    if (from < to && k > from && k <= to) return -h;
    if (from > to && k >= to && k < from) return h;
    return 0;
  };

  const counts: Record<string, number> = {};

  return (
    <div ref={listRef} className="ep-queue-list custom-scrollbar" data-dragging={!!drag}>
      {before}

      {queue.map((song, idx) => {
        const isCurrent = idx === queueIndex;
        const canSwipe = idx > queueIndex;
        const dragged = drag?.from === idx;
        const shift = shiftFor(idx);
        const seen = (counts[song.id] = (counts[song.id] || 0) + 1);
        return (
          <div
            key={`${song.id}#${seen}`}
            className="ep-row"
            data-current={isCurrent}
            data-dragged={dragged}
            style={shift ? { transform: `translateY(${shift}px)` } : undefined}
          >
            {canSwipe && (
              <div className="ep-row-reveal" aria-hidden="true">
                <Trash2 className="w-4 h-4" />
                <span>Remove</span>
              </div>
            )}
            <div
              className="ep-row-body"
              tabIndex={canSwipe ? 0 : undefined}
              aria-label={canSwipe ? `${song.title}. Press Delete to remove from queue.` : undefined}
              onClick={() => onPlay(idx)}
              onClickCapture={onRowClickCapture}
              onPointerDown={canSwipe ? (e) => onRowDown(e, idx) : undefined}
              onPointerMove={canSwipe ? onRowMove : undefined}
              onPointerUp={canSwipe ? (e) => finishSwipe(e, false) : undefined}
              onPointerCancel={canSwipe ? (e) => finishSwipe(e, true) : undefined}
              onKeyDown={
                canSwipe
                  ? (e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Delete' || e.key === 'Backspace') {
                        e.preventDefault();
                        onRemove(idx);
                      } else if (e.key === 'Enter') {
                        onPlay(idx);
                      }
                    }
                  : undefined
              }
            >
              <div className="ep-row-lead">
                <span className="ep-row-idx">
                  {isCurrent ? (
                    <span className="ep-eq-mini" data-on={isPlaying} aria-label={isPlaying ? 'Playing' : 'Paused'}>
                      <i />
                      <i />
                      <i />
                    </span>
                  ) : (
                    idx + 1
                  )}
                </span>
                <img
                  src={song.image || FALLBACK_IMG}
                  alt={song.title}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  draggable={false}
                />
                <div className="ep-row-text">
                  <p className="ep-row-title" title={song.title}>
                    <Marquee>{song.title}</Marquee>
                  </p>
                  <p className="ep-row-sub">
                    <Marquee>{song.primary_artists || song.singers || song.subtitle || song.album}</Marquee>
                  </p>
                </div>
              </div>

              <div className="ep-row-end">
                <span className="ep-row-dur">{song.duration ? formatTime(song.duration) : ''}</span>
                {canSwipe && (
                  <button
                    className="ep-row-btn ep-grip"
                    onClick={(e) => e.stopPropagation()}
                    onPointerDown={(e) => onHandleDown(e, idx)}
                    onPointerMove={onHandleMove}
                    onPointerUp={() => endDrag(true)}
                    onPointerCancel={() => endDrag(false)}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowUp' && idx - 1 >= minIdx) {
                        e.preventDefault();
                        onMove(idx, idx - 1);
                      } else if (e.key === 'ArrowDown' && idx + 1 <= maxIdx) {
                        e.preventDefault();
                        onMove(idx, idx + 1);
                      }
                    }}
                    title="Drag to reorder"
                    aria-label={`Reorder ${song.title}. Use arrow keys to move.`}
                  >
                    <GripVertical className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })}

      {queue.length > queueIndex + 2 && (
        <p className="ep-queue-hint">Swipe a song left to remove · drag ≡ to reorder</p>
      )}

      {after}
    </div>
  );
};
