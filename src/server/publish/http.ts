import { NextResponse } from 'next/server';
import { LibraryError } from '@/server/library/store';
import { TaxonomyError } from '@/server/taxonomy';
import { PrivacyError } from './private';
import { PublishError } from './store';

// what a publish request may be told about why it failed
export function publishFailure(err: unknown) {
  if (err instanceof PublishError || err instanceof LibraryError || err instanceof TaxonomyError || err instanceof PrivacyError) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  console.error('publish', err);
  return NextResponse.json({ error: 'The library could not be reached' }, { status: 500 });
}
