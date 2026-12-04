'use client';

import { useEffect, useState } from 'react';

export function LoginNext({ path }: { path: string }) {
  const [next, setNext] = useState(path);
  useEffect(() => {
    setNext(path === '/studio/' && location.hash ? path + location.hash : path);
  }, [path]);
  return <input type="hidden" name="next" value={next} />;
}
