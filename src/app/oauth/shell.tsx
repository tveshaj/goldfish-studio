import type { ReactNode } from 'react';
import brand from '@/brand.json';
import { studioAppearance, studioLogo } from '../studio-appearance';
import '../login/login.css';
import './oauth.css';

export async function OAuthShell({ children }: { children: ReactNode }) {
  const appearance = await studioAppearance();
  return (
    <div className={`page gs-login gs-oauth gs-login--${appearance}`}>
      <main>
        <img className="gs-login-logo" src={studioLogo(appearance)} alt={brand.name} width={162} height={48} />
        {children}
      </main>
      <footer>Connected apps are managed in Studio → Connected apps.</footer>
    </div>
  );
}

export function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <h1 className="gs-oauth-title">{title}</h1>
      <p className="gs-oauth-hint">{children}</p>
    </>
  );
}
