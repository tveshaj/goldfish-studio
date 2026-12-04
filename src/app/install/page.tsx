import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasAccount } from '@/server/account';
import brand from '@/brand.json';
import { install } from './actions';
import { studioAppearance, studioIcons, studioLogo, studioViewport } from '../studio-appearance';
import '../login/login.css';

export const dynamic = 'force-dynamic';
export const generateViewport = studioViewport;
export const metadata: Metadata = {
  title: { absolute: `Set up — ${brand.name}` }, robots: { index: false, follow: false },
  icons: studioIcons,
};

const ERRORS: Record<string, string> = {
  details: 'Enter a name, a valid username and email address.',
  password: 'Use a password of at least 10 characters and make sure both entries match.',
  complete: 'The studio has already been set up. Sign in instead.',
};

export default async function InstallPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await hasAccount()) notFound();
  const { error } = await searchParams;
  const appearance = await studioAppearance();
  return (
    <div className={`page gs-login gs-install gs-login--${appearance}`}>
      <main>
        <img className="gs-login-logo" src={studioLogo(appearance)} alt="" width={162} height={48} />
        <h1>Set up {brand.name}</h1>
        <p>Create the administrator account for this studio.</p>
        <form action={install}>
          <label className="username">
            <span>Name</span>
            <input name="name" autoComplete="name" maxLength={100} required autoFocus />
          </label>
          <label className="username">
            <span>Username</span>
            <input name="username" autoComplete="username" minLength={3} maxLength={32} title="Use 3–32 letters, numbers, dots, underscores or hyphens." autoCapitalize="off" autoCorrect="off" spellCheck={false} required />
          </label>
          <label className="username">
            <span>Email</span>
            <input name="email" type="email" autoComplete="email" maxLength={254} required />
          </label>
          <label className="username">
            <span>Password</span>
            <input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={200} required />
          </label>
          <label className="username">
            <span>Password again</span>
            <input name="confirmation" type="password" autoComplete="new-password" minLength={10} maxLength={200} required />
          </label>
          {error && ERRORS[error] ? <p className="error" role="alert">{ERRORS[error]}</p> : null}
          <button type="submit">Create account</button>
        </form>
      </main>
      <footer><a href="/">Back to the site</a></footer>
    </div>
  );
}
