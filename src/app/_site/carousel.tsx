'use client';

import { Children, useEffect, useRef, useState, type ReactNode } from 'react';

// Testimonials past three: a row that turns a page at a time. Without script it
// still scrolls sideways; the buttons only move it a whole page.
export function QuoteCarousel({ label, children }: { label: string; children: ReactNode }) {
  const track = useRef<HTMLUListElement>(null);
  const [ends, setEnds] = useState({ start: true, end: false });
  const [page, setPage] = useState({ at: 1, of: 1 });

  // how wide one testimonial is with its gap, and how many show at once
  const measure = (el: HTMLUListElement) => {
    const first = el.querySelector('li');
    const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
    const step = (first ? first.getBoundingClientRect().width : el.clientWidth) + gap;
    return { step, perPage: Math.max(1, Math.round((el.clientWidth + gap) / step)) };
  };

  useEffect(() => {
    const el = track.current;
    if (!el) return;
    const look = () => {
      const max = el.scrollWidth - el.clientWidth;
      const { step, perPage } = measure(el);
      const pages = Math.max(1, Math.ceil(el.children.length / perPage));
      const end = el.scrollLeft >= max - 1;
      setEnds({ start: el.scrollLeft <= 1, end });
      setPage({ at: end ? pages : Math.min(pages, Math.round(el.scrollLeft / (step * perPage)) + 1), of: pages });
    };
    look();
    el.addEventListener('scroll', look, { passive: true });
    window.addEventListener('resize', look);
    return () => { el.removeEventListener('scroll', look); window.removeEventListener('resize', look); };
  }, []);

  const turn = (by: number) => {
    const el = track.current;
    if (!el) return;
    const { step, perPage } = measure(el);
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: by * step * perPage, behavior: still ? 'auto' : 'smooth' });
  };

  return (
    <div className="sec-carousel" role="group" aria-roledescription="carousel" aria-label={label}>
      <ul ref={track} className="sec-quotes is-carousel" tabIndex={0} aria-label={`${Children.count(children)} testimonials. Scroll sideways for more.`}>
        {children}
      </ul>
      <div className="sec-carousel-nav">
        <span className="sec-carousel-at" aria-live="polite">{page.of > 1 ? `${page.at} of ${page.of}` : ''}</span>
        <button type="button" onClick={() => turn(-1)} disabled={ends.start} aria-label="Previous testimonials">←</button>
        <button type="button" onClick={() => turn(1)} disabled={ends.end} aria-label="Next testimonials">→</button>
      </div>
    </div>
  );
}
