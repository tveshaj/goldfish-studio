'use client';

import { useEffect, useRef, useState } from 'react';

export function NarrationPlayer({ id }: { id: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [started, setStarted] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (started) audio.current?.focus();
  }, [started]);

  function listen() {
    const player = audio.current;
    if (!player) return;
    player.src = `/narration/${encodeURIComponent(id)}`;
    setStarted(true);
    setError('');
    player.play().catch(() => setError('Playback could not start. Try the audio controls.'));
  }

  return (
    <div className="reading-narration">
      {!started ? <button className="button" type="button" onClick={listen}>Listen</button> : null}
      <audio ref={audio} controls preload="none" aria-label="Audio narration" hidden={!started}
        onError={() => setError('The recording could not be played.')} />
      {error ? <p role="status">{error}</p> : null}
    </div>
  );
}
