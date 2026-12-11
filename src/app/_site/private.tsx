import { CopyPassword, UnlockField } from './private-field';
import { unlock } from './unlock';

// Private chapters and articles, as readers meet them (src/server/publish/private.ts)

export function LockIcon() {
  return <span className="lock-icon" aria-hidden="true" />;
}

/** beside a date or in the contents: "Private", or "Unlocked" once this reader has opened it */
export function PrivateLabel({ open = false }: { open?: boolean }) {
  return <span className={`private-label${open ? ' is-open' : ''}`}><LockIcon />{open ? 'Unlocked' : 'Private'}</span>;
}

export type UnlockError = 'wrong' | 'wait' | null;
export const unlockError = (v: string | string[] | undefined): UnlockError => (v === 'wrong' || v === 'wait' ? v : null);

/** in place of the words: the box for the password the author shared */
export function LockedBox({ what, type, slug, chapter = '', error }: {
  what: 'chapter' | 'article'; type: 'book' | 'article'; slug: string; chapter?: string; error: UnlockError;
}) {
  const message = error === 'wait' ? 'Too many tries. Try again in 15 minutes.'
    : error === 'wrong' ? 'That password isn’t right.' : 'It stays unlocked until you close your browser.';
  return (
    <section className="locked" aria-labelledby="locked-title">
      <h2 id="locked-title"><LockIcon />This {what} is private</h2>
      <p>Enter the password the author shared with you.</p>
      <form action={unlock}>
        <input type="hidden" name="type" value={type} />
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="chapter" value={chapter} />
        <UnlockField invalid={error === 'wrong'} disabled={error === 'wait'} describedBy="unlock-message" />
        <p id="unlock-message" className={error ? 'error' : 'locked-hint'} role={error ? 'alert' : undefined}>{message}</p>
        <button type="submit" className="button" disabled={error === 'wait'}>Read</button>
      </form>
    </section>
  );
}

/** what the signed-in writer sees on their own private page */
export function PrivateBar({ password }: { password: string }) {
  return (
    <div className="private-bar" role="note">
      <LockIcon />
      <span className="private-bar-words"><strong>Private.</strong> Readers need the password <code>{password}</code>. You see the text because you’re signed in.</span>
      <CopyPassword password={password} />
    </div>
  );
}
