import { readAccount } from '@/server/account';
import { decideAction } from './actions';

const NEVER = [
  'Change your theme, fonts, settings or account',
  'Delete a book, article or chapter',
  'Use a picture from your site you didn’t give it',
  'Publish without your yes',
];

const CHOICES = [
  { value: 'read', name: 'Read only', says: 'Read your books, articles, home page and analytics. Change nothing.' },
  { value: 'draft', name: 'Read and edit drafts', says: 'Edit drafts alongside you and arrange the home page draft. Nothing reaches readers: you publish from the studio.' },
  { value: 'publish', name: 'Read, edit and publish with my yes', says: 'Also publish, only after showing you exactly what will change and hearing you say yes.' },
];

// The question the writer answers for an app: the same for a browser sign-in and a device code
export async function Consent({ token, clientName, scope, returnTo, device }: {
  token: string; clientName: string; scope: string; returnTo?: string; device?: string;
}) {
  const account = await readAccount();
  // the choices go up to what the app asked for; editing drafts is chosen to begin with
  const choices = CHOICES.slice(0, scope === 'goldfish:publish' ? 3 : scope === 'goldfish:draft' ? 2 : 1);
  return (
    <form action={decideAction}>
      <input type="hidden" name="consent" value={token} />
      <h1 className="gs-oauth-title">{clientName} wants to connect to your studio</h1>
      <p className="gs-oauth-hint">
        Signed in as {account?.name || 'the writer'}.{' '}
        {device ? `It’s the app showing the code ${device}.` : returnTo ? `You’ll go back to ${returnTo} after this.` : null}
      </p>
      {choices.length > 1 ? (
        <fieldset>
          <legend>What may {clientName} do?</legend>
          {choices.map((c) => (
            <label key={c.value} className="gs-oauth-choice">
              <input type="radio" name="access" value={c.value} defaultChecked={c.value === 'draft'} />
              <strong>{c.name}</strong>
              <span>{c.says}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="gs-oauth-hint">{clientName} asks to <strong>read</strong> your books, articles, home page and analytics. It can’t change anything.</p>
      )}
      <div className="gs-oauth-never">
        <p>It can never</p>
        <ul>{NEVER.map((t) => <li key={t}>{t}</li>)}</ul>
      </div>
      <div className="gs-oauth-actions">
        <button type="submit" name="decision" value="deny" className="gs-oauth-deny">Deny</button>
        <button type="submit" name="decision" value="allow">Allow</button>
      </div>
    </form>
  );
}
