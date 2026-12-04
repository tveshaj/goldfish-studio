import { db } from '@/server/db/client';
import { pgBackend } from './files';
import { createLibrary, type Library } from './store';

export const backend = () => pgBackend(db());
// (made per call: one kept across a dev reload would be the old code)
export const library = (): Library => createLibrary(backend());
