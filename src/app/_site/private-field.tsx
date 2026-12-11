'use client';

import { useState } from 'react';

// The password a reader was given, with a way to see what was typed before sending it
export function UnlockField({ invalid, disabled, describedBy }: { invalid: boolean; disabled: boolean; describedBy: string }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="password">
      <label htmlFor="unlock-password" className="visually-hidden">Password</label>
      <div className="password-row">
        <input
          id="unlock-password" type={shown ? 'text' : 'password'} name="password" autoComplete="off"
          autoCapitalize="off" autoCorrect="off" spellCheck={false} enterKeyHint="go" required
          disabled={disabled} aria-invalid={invalid || undefined} aria-describedby={describedBy} autoFocus={invalid}
        />
        <button type="button" className="password-show" aria-pressed={shown} disabled={disabled} onClick={() => setShown(!shown)}>
          {shown ? 'Hide' : 'Show'}
        </button>
      </div>
    </div>
  );
}

// The writer, reading their own private page: the password to hand out, ready to copy
export function CopyPassword({ password }: { password: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" onClick={() => navigator.clipboard?.writeText(password).then(() => setCopied(true), () => {})}>
      {copied ? 'Copied' : 'Copy password'}
    </button>
  );
}
