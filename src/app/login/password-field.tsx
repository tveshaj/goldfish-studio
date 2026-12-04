'use client';

import { useState } from 'react';

// The password, and a way to check what was typed before sending it
export function PasswordField() {
  const [shown, setShown] = useState(false);
  return (
    <div className="password">
      <label htmlFor="password">Password</label>
      <div className="password-row">
        <input
          id="password" type={shown ? 'text' : 'password'} name="password" autoComplete="current-password"
          autoCapitalize="off" autoCorrect="off" spellCheck={false} enterKeyHint="go" required
        />
        <button type="button" className="password-show" aria-pressed={shown} onClick={() => setShown(!shown)}>
          {shown ? 'Hide password' : 'Show password'}
        </button>
      </div>
    </div>
  );
}
