import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { hasAccount } from '@/server/account';
import brand from '@/brand.json';
import { login } from './actions';
import { PasswordField } from './password-field';
import { LoginNext } from './login-next';
import { studioAppearance, studioIcons, studioLogo, studioViewport } from '../studio-appearance';
import './login.css';

export const metadata: Metadata = {
  title: { absolute: `Sign in — ${brand.name}` }, robots: { index: false, follow: false },
  icons: studioIcons,
};

export const dynamic = 'force-dynamic';
export const generateViewport = studioViewport;

const ERRORS: Record<string, string> = {
  wrong: 'That username or password is not right.',
  wait: 'Too many tries. Wait fifteen minutes and try again.',
  expired: 'Your session expired. Sign in again to continue.',
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  if (!(await hasAccount())) redirect('/install');
  const { error, next } = await searchParams;
  const appearance = await studioAppearance();
  return (
    <div className={`page gs-login gs-login--${appearance}`}>
      <main>
        <h1 className="gs-login-brand"><img src={studioLogo(appearance)} alt={brand.name} width={162} height={48} /></h1>
        <form action={login}>
          <LoginNext path={next ?? '/studio/'} />
          <label className="username">
            <span>Username</span>
            <input id="username" name="username" autoComplete="username" autoCapitalize="off" autoCorrect="off" spellCheck={false} required autoFocus />
          </label>
          <PasswordField />
          {error && ERRORS[error] ? <p className="error" role="alert">{ERRORS[error]}</p> : null}
          <button type="submit">Sign in</button>
        </form>
      </main>
      <footer>
        <a href="/">Back to the site</a>
      </footer>
    </div>
  );
}
