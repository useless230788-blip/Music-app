import './marquee.css';
import React, { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

/**
 * Single-line text that slides back and forth (with a pause at each end) ONLY
 * when it doesn't fit. Short text stays still; with `enabled={false}` or
 * prefers-reduced-motion it falls back to a normal ellipsis.
 */
export const Marquee: React.FC<{ children: ReactNode; enabled?: boolean; className?: string }> = ({
  children,
  enabled = true,
  className = '',
}) => {
  const boxRef = useRef<HTMLSpanElement | null>(null);
  const innerRef = useRef<HTMLSpanElement | null>(null);
  const [shift, setShift] = useState(0);

  useEffect(() => {
    const box = boxRef.current;
    const inner = innerRef.current;
    if (!box || !inner) return;
    const measure = () => {
      const overflow = Math.ceil(inner.getBoundingClientRect().width - box.clientWidth);
      setShift(overflow > 2 ? overflow + 6 : 0);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    ro.observe(inner);
    return () => ro.disconnect();
  }, []);

  const sliding = enabled && shift > 0;
  const style = sliding
    ? ({ '--ep-shift': `-${shift}px`, '--ep-dur': `${Math.min(30, Math.max(6, shift / 33))}s` } as CSSProperties)
    : undefined;

  return (
    <span ref={boxRef} className={`ep-marq ${className}`} data-slide={sliding} style={style}>
      <span ref={innerRef} className="ep-marq-in">
        {children}
      </span>
    </span>
  );
};
