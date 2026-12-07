import { randomBytes, scryptSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import postgres from 'postgres';

export const MIN_PASSWORD = 10;
export const MAX_PASSWORD = 200;

export function hashPassword(password) {
  const salt = randomBytes(16);
  return `scrypt:${salt.toString('hex')}:${scryptSync(password, salt, 64).toString('hex')}`;
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) {
    throw new Error(`Password must be between ${MIN_PASSWORD} and ${MAX_PASSWORD} characters.`);
  }
}

export async function resetAccountPassword(sql, password) {
  validatePassword(password);
  const passwordHash = hashPassword(password);
  return sql.begin(async (tx) => {
    const rows = await tx`
      update studio_account set password_hash = ${passwordHash}
      where id = 1 returning username`;
    if (rows.length === 0) {
      throw new Error('No studio account found. Open /install to set up the studio first.');
    }
    await tx`
      insert into site_settings (key, value) values ('session_epoch', '1')
      on conflict (key) do update set value = (site_settings.value::int + 1)::text`;
    await tx`delete from login_attempts`;
    return { username: rows[0].username };
  });
}

function loadEnvFile(name) {
  try {
    for (const line of readFileSync(name, 'utf8').split('\n')) {
      const m = line.match(/^([A-Z_]+)=(.*)$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
    }
  } catch { /* no such file */ }
}

function promptHidden(promptText) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    stdout.write(promptText);
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let value = '';
    const cleanup = () => {
      stdin.removeListener('data', onData);
      stdin.setRawMode(Boolean(wasRaw));
      stdin.pause();
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\u0003') { // Ctrl+C
          cleanup();
          stdout.write('\n');
          reject(new Error('Cancelled.'));
          return;
        }
        if (ch === '\r' || ch === '\n') {
          cleanup();
          stdout.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          value = value.slice(0, -1);
        } else if (ch >= ' ') {
          value += ch;
        }
      }
    };
    stdin.on('data', onData);
  });
}

async function readStdinPassword() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const firstLine = Buffer.concat(chunks).toString('utf8').split(/\r?\n/, 1)[0] ?? '';
  return firstLine;
}

function parseArgs(argv) {
  let databaseUrl = null;
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--database-url') {
      databaseUrl = argv[++i] ?? null;
      if (!databaseUrl) throw new Error('Missing value for --database-url');
    } else if (arg.startsWith('--database-url=')) {
      databaseUrl = arg.slice('--database-url='.length);
    } else if (!arg.startsWith('-') && !databaseUrl) {
      databaseUrl = arg;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { databaseUrl, help };
}

function usage() {
  console.log([
    'Reset the Goldfish Studio administrator password.',
    '',
    'Usage:',
    '  pnpm reset-password [database-url]',
    '  DATABASE_URL=postgres://... pnpm reset-password',
    '  printf "%s\\n" "$NEW_PASSWORD" | pnpm reset-password',
    '',
    'Reads DATABASE_URL from the environment, .env.local, or .env.',
    'All active studio sessions are signed out and login rate limits are cleared.',
  ].join('\n'));
}

async function main() {
  loadEnvFile('.env.local');
  loadEnvFile('.env');

  const { databaseUrl, help } = parseArgs(process.argv.slice(2));
  if (help) {
    usage();
    return;
  }

  const url = databaseUrl || process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');

  let password;
  if (process.stdin.isTTY) {
    password = await promptHidden('New password: ');
    validatePassword(password);
    const confirmation = await promptHidden('New password again: ');
    if (password !== confirmation) throw new Error('The two passwords do not match.');
  } else {
    password = await readStdinPassword();
    validatePassword(password);
  }

  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const { username } = await resetAccountPassword(sql, password);
    console.log(`Password reset for "${username}". All existing sessions have been signed out.`);
  } finally {
    await sql.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
