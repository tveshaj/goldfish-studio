import { NextResponse } from 'next/server';
import { clientIp, getSession, recordFailedAttempt, stampNewSession, tooManyAttempts, verifyPassword } from '@/server/auth';
import { hashPassword, MIN_PASSWORD } from '@/server/password';
import { updatePassword } from '@/server/account';
import { nextSessionEpoch } from '@/server/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const current = body?.current;
  const next = body?.next;
  if (typeof current !== 'string' || typeof next !== 'string') return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  if (next.length < MIN_PASSWORD || next.length > 200) {
    return NextResponse.json({ error: `A password is ${MIN_PASSWORD} characters or more` }, { status: 400 });
  }
  // (guessing the current password here is guessing it at the door)
  const ip = await clientIp();
  if (await tooManyAttempts(ip)) return NextResponse.json({ error: 'Too many tries. Wait fifteen minutes.' }, { status: 429 });
  if (!(await verifyPassword(current))) {
    await recordFailedAttempt(ip);
    return NextResponse.json({ error: 'The current password is not right' }, { status: 403 });
  }
  if (!(await updatePassword(hashPassword(next)))) {
    return NextResponse.json({ error: 'The studio account was not found' }, { status: 404 });
  }
  // every session from before is over; this one carries on
  const session = await getSession();
  Object.assign(session, stampNewSession(await nextSessionEpoch()));
  await session.save();
  return NextResponse.json({ result: true });
}
