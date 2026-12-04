'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

export function ReadingHeaderControls({ siteTitle, cta, shareUrl, preview, book }: {
  siteTitle: string; cta: { label: string; href: string } | null;
  shareUrl: string | null; preview: boolean; book?: { href: string };
}) {
  const header = useRef<HTMLElement>(null);
  const [ready, setReady] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [message, setMessage] = useState('');
  const [manualUrl, setManualUrl] = useState('');

  useEffect(() => {
    setReady(true);
    let directionY = window.scrollY;
    const scroll = () => {
      const y = Math.max(0, Math.min(window.scrollY, document.documentElement.scrollHeight - window.innerHeight));
      if (y <= (header.current?.offsetHeight ?? 0)) {
        setHidden(false);
        directionY = y;
      } else if (Math.abs(y - directionY) >= 8) {
        setHidden(y > directionY);
        directionY = y;
      }
    };
    window.addEventListener('scroll', scroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', scroll);
    };
  }, []);

  async function share() {
    if (!shareUrl) return;
    setMessage('');
    setManualUrl('');
    if (navigator.share) {
      try {
        await navigator.share({ title: siteTitle, url: shareUrl });
        return;
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
        setMessage('Sharing was unavailable. Copy the link below.');
        setManualUrl(shareUrl);
        return;
      }
    }
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(shareUrl);
      setMessage('Link copied.');
    } catch {
      setMessage('Could not copy the link. Select it below to copy.');
      setManualUrl(shareUrl);
    }
  }

  return (
    <header ref={header} className={`reading-header${hidden && !manualUrl ? ' is-hidden' : ''}`}>
      <div className="reading-header-row">
        <div className="reading-header-start">
          <Link className="reading-header-control reading-icon-control" href={book ? `${book.href}#contents-label` : '/'}
            aria-label={book ? 'Back to contents' : 'Back to home'} title={book ? 'Back to contents' : 'Back to home'}>
            <span className="reading-icon reading-icon-back" aria-hidden="true" />
          </Link>
        </div>
        <Link href="/" className="reading-site-name" title={siteTitle}>{siteTitle}</Link>
        <div className="reading-header-actions">
          {shareUrl ? ready
            ? <button className="reading-header-control reading-icon-control" type="button" aria-label={preview ? 'Share published page' : 'Share'} title={preview ? 'Share the published page, not this draft' : 'Share'} onClick={share}><span className="reading-icon reading-icon-share" aria-hidden="true" /></button>
            : <a className="reading-header-control reading-icon-control" href={shareUrl} aria-label="View published page" title="View published page"><span className="reading-icon reading-icon-share" aria-hidden="true" /></a>
            : null}
          {cta ? <a className="button button-outline reading-header-cta" href={cta.href}>{cta.label}</a> : null}
        </div>
      </div>
      {message ? <div className="reading-share-feedback">
        <span role="status">{message}</span>
        {manualUrl ? <input aria-label="Public link" readOnly value={manualUrl} onFocus={(event) => event.currentTarget.select()} /> : null}
        <button type="button" className="reading-header-control" onClick={() => { setManualUrl(''); setMessage(''); }}>Close</button>
      </div> : null}
    </header>
  );
}
