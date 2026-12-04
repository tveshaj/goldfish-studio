import { NextResponse } from 'next/server';
import { normalizeUsername, readAccount, updateAccount, validEmail, validUsername } from '@/server/account';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const account = await readAccount();
  if (!account) return NextResponse.json({ error: 'The studio has not been installed' }, { status: 503 });
  return NextResponse.json({ result: { name: account.name, username: account.username, email: account.email } });
}

export async function PUT(req: Request) {
  const body = await req.json().catch(() => null);
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const username = normalizeUsername(typeof body?.username === 'string' ? body.username : '');
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!name || name.length > 100 || !validUsername(username) || !validEmail(email)) {
    return NextResponse.json({ error: 'Enter a name, a valid username and email address' }, { status: 400 });
  }
  if (!(await updateAccount({ name, username, email }))) {
    return NextResponse.json({ error: 'The studio account was not found' }, { status: 404 });
  }
  return NextResponse.json({ result: { name, username, email } });
}
