import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmod, lstat, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import postgres from 'postgres';
import { pathToFileURL } from 'node:url';

const ENV_LOCAL = '.env.local';
const COMPOSE_FILE = 'compose.dev.yml';
const DEFAULT_LOCAL_DB_PORT = 5433;

export function parseEnvText(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (match) values[match[1]] = match[2];
  }
  return values;
}

export function updateEnvText(text, updates) {
  for (const [key, value] of Object.entries(updates)) {
    if (!/^[A-Z_][A-Z0-9_]*$/.test(key) || /[\r\n]/.test(value)) {
      throw new Error('Cannot write an invalid environment setting.');
    }
  }

  const hasTrailingNewline = text.endsWith('\n');
  const lines = text ? text.split(/\r?\n/) : [];
  if (hasTrailingNewline) lines.pop();

  const written = new Set();
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^([A-Z_][A-Z0-9_]*)=/);
    if (!match || !(match[1] in updates)) continue;
    lines[i] = `${match[1]}=${updates[match[1]]}`;
    written.add(match[1]);
  }

  for (const [key, value] of Object.entries(updates)) {
    if (!written.has(key)) lines.push(`${key}=${value}`);
  }
  return `${lines.join('\n')}\n`;
}

export function validateDatabaseUrl(value) {
  if (typeof value !== 'string' || /[\r\n]/.test(value)) {
    throw new Error('Enter a PostgreSQL connection string.');
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Enter a valid PostgreSQL connection string.');
  }

  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || url.pathname.length < 2 || url.hash) {
    throw new Error('Enter a PostgreSQL connection string with a database name.');
  }
  return value;
}

function usage() {
  console.log([
    'Configure Goldfish Studio for local development.',
    '',
    'Usage:',
    '  pnpm run setup',
    '',
    'The interactive setup can start PostgreSQL with Docker Compose, configure an existing PostgreSQL database,',
    'or show manual setup instructions. Secrets are written to the ignored .env.local file and are not printed.',
  ].join('\n'));
}

async function readOptionalFile(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}

async function readEnvironment() {
  const localStat = await lstat(ENV_LOCAL).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (localStat && (!localStat.isFile() || localStat.isSymbolicLink())) {
    throw new Error(`${ENV_LOCAL} must be a regular file, not a symlink or directory.`);
  }
  const [localText, defaultText] = await Promise.all([
    readOptionalFile(ENV_LOCAL),
    readOptionalFile('.env'),
  ]);

  return {
    localText,
    local: parseEnvText(localText),
    defaults: parseEnvText(defaultText),
  };
}

async function writeEnvironment(text) {
  const temporary = `${ENV_LOCAL}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    await writeFile(temporary, text, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    await rename(temporary, ENV_LOCAL);
    if (process.platform !== 'win32') await chmod(ENV_LOCAL, 0o600);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

function prompt(text) {
  const readline = createInterface({ input: process.stdin, output: process.stdout });
  return readline.question(text).finally(() => readline.close());
}

async function confirm(text, defaultValue = false) {
  const answer = (await prompt(`${text} ${defaultValue ? '[Y/n]' : '[y/N]'} `)).trim().toLowerCase();
  if (!answer) return defaultValue;
  return answer === 'y' || answer === 'yes';
}

function promptHidden(text) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
      reject(new Error('A secure interactive terminal is required for entering a connection string.'));
      return;
    }

    stdout.write(text);
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.resume();

    let value = '';
    const cleanup = () => {
      stdin.removeListener('data', onData);
      stdin.setRawMode(Boolean(wasRaw));
      stdin.pause();
    };
    const onData = (chunk) => {
      for (const character of chunk) {
        if (character === '\u0003' || character === '\u0004') {
          cleanup();
          stdout.write('\n');
          reject(new Error('Setup cancelled.'));
          return;
        }
        if (character === '\r' || character === '\n') {
          cleanup();
          stdout.write('\n');
          resolve(value);
          return;
        }
        if (character === '\u007f' || character === '\b') {
          value = Array.from(value).slice(0, -1).join('');
        } else if (character >= ' ') {
          value += character;
        }
      }
    };
    stdin.on('data', onData);
  });
}

function showNeonInstructions() {
  console.log([
    '',
    'For Neon:',
    '  1. Create a Neon project and a dedicated, empty database.',
    '  2. In the Neon dashboard, open Connect and choose the Direct connection (not pooled).',
    '  3. Copy the PostgreSQL connection string, including sslmode=require if shown.',
    '  4. Paste it at the hidden prompt. Goldfish will test it before saving it to .env.local.',
    '',
    'Use a database reserved for Goldfish, not one containing unrelated data. The connection string is a secret.',
    '',
  ].join('\n'));
}

function showManualInstructions() {
  console.log([
    '',
    'Manual setup:',
    '  1. Copy .env.example to .env.local and set DATABASE_URL for a dedicated PostgreSQL database.',
    '  2. Set SESSION_SECRET to a random value of at least 32 characters.',
    '     Generate one with: openssl rand -hex 32',
    '  3. For Neon, create a project, choose a Direct connection, and copy its connection string.',
    '     Use the direct (not pooled) URL for migrations; keep sslmode=require if Neon provides it.',
    '  4. Run pnpm db:migrate, then pnpm dev.',
    '',
    'Do not put the connection string in a command argument or commit .env.local.',
    '',
  ].join('\n'));
}

function assertShellDatabaseMatches(url) {
  if (process.env.DATABASE_URL !== undefined && process.env.DATABASE_URL !== url) {
    throw new Error('DATABASE_URL is set in this shell and would override .env.local. Unset it and run pnpm run setup again.');
  }
}

async function confirmDatabaseReplacement(environment, url) {
  const previous = environment.local.DATABASE_URL ?? environment.defaults.DATABASE_URL;
  if (!previous || previous === url) return;
  const accepted = await confirm('A DATABASE_URL is already configured. Replace it in .env.local?', false);
  if (!accepted) throw new Error('Configuration was not changed.');
}

function sessionSecret(environment) {
  return process.env.SESSION_SECRET ?? environment.local.SESSION_SECRET ?? environment.defaults.SESSION_SECRET ?? '';
}

async function chooseSessionSecret(environment, updates) {
  const current = sessionSecret(environment);
  if (current.length >= 32) {
    if (
      process.env.SESSION_SECRET !== undefined
      && (!environment.local.SESSION_SECRET || environment.local.SESSION_SECRET.length < 32)
    ) {
      updates.SESSION_SECRET = process.env.SESSION_SECRET;
    }
    return;
  }
  if (process.env.SESSION_SECRET !== undefined) {
    throw new Error('SESSION_SECRET in this shell must be at least 32 characters. Correct it or unset it, then rerun setup.');
  }
  if (current && !(await confirm('The configured SESSION_SECRET is too short. Replace it with a new secret?', false))) {
    throw new Error('Configuration was not changed.');
  }
  updates.SESSION_SECRET = randomBytes(32).toString('hex');
}

function localDatabaseSettings(environment) {
  const previousUrl = environment.local.DATABASE_URL ?? '';
  let previousLocalUrl;
  try {
    previousLocalUrl = new URL(previousUrl);
  } catch {
    previousLocalUrl = null;
  }

  const isPreviousGoldfishContainer = previousLocalUrl
    && ['postgres:', 'postgresql:'].includes(previousLocalUrl.protocol)
    && previousLocalUrl.hostname === '127.0.0.1'
    && previousLocalUrl.pathname === '/goldfish_dev'
    && previousLocalUrl.username === 'goldfish';
  const storedPassword = environment.local.GOLDFISH_LOCAL_DB_PASSWORD;
  const urlPassword = isPreviousGoldfishContainer ? decodeURIComponent(previousLocalUrl.password) : '';
  const password = storedPassword || urlPassword || randomBytes(32).toString('hex');
  const port = environment.local.GOLDFISH_LOCAL_DB_PORT
    ?? (isPreviousGoldfishContainer && previousLocalUrl.port ? previousLocalUrl.port : String(DEFAULT_LOCAL_DB_PORT));

  if (!/^[a-f0-9]{64}$/.test(password)) {
    throw new Error('GOLDFISH_LOCAL_DB_PASSWORD is invalid. Remove or correct it in .env.local, then rerun setup.');
  }
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('GOLDFISH_LOCAL_DB_PORT must be a port number from 1 to 65535.');
  }

  return {
    password,
    port,
    url: `postgres://goldfish:${password}@127.0.0.1:${port}/goldfish_dev`,
  };
}

function dockerAvailable() {
  const compose = spawnSync('docker', ['compose', 'version'], { stdio: 'ignore', timeout: 10_000 });
  if (compose.error || compose.status !== 0) {
    throw new Error('Docker Compose v2 is required for the local database option. Install Docker Desktop or Docker Engine with the Compose plugin, then run pnpm run setup again.');
  }
  const daemon = spawnSync('docker', ['info'], { stdio: 'ignore', timeout: 10_000 });
  if (daemon.error || daemon.status !== 0) {
    throw new Error('The Docker daemon is not running. Start Docker, then run pnpm run setup again or choose an existing PostgreSQL database.');
  }
}

function startLocalDatabase(environment) {
  const result = spawnSync('docker', [
    'compose',
    '--project-name', 'goldfish-dev',
    '--env-file', ENV_LOCAL,
    '--file', COMPOSE_FILE,
    'up', '--detach', 'db',
  ], {
    stdio: 'inherit',
    timeout: 120_000,
    env: {
      ...process.env,
      GOLDFISH_LOCAL_DB_PASSWORD: environment.local.GOLDFISH_LOCAL_DB_PASSWORD,
      GOLDFISH_LOCAL_DB_PORT: environment.local.GOLDFISH_LOCAL_DB_PORT,
    },
  });
  if (result.error) throw new Error(`Could not start Docker Compose: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`Docker Compose failed with exit code ${result.status ?? 'unknown'}. Check the output above; existing database volumes were not removed.`);
}

async function connectionErrorCode(url) {
  let sql;
  try {
    sql = postgres(url, { max: 1, connect_timeout: 3, onnotice: () => {} });
  } catch (error) {
    return typeof error?.code === 'string' ? error.code : 'invalid connection settings';
  }
  try {
    await sql`select 1`;
    return null;
  } catch (error) {
    return typeof error?.code === 'string' ? error.code : 'connection error';
  } finally {
    await sql.end({ timeout: 3 });
  }
}

async function verifyConnection(url, waitForLocal = false) {
  if (!waitForLocal) {
    const errorCode = await connectionErrorCode(url);
    if (errorCode) {
      throw new Error(`Could not connect to PostgreSQL (${errorCode}). Check the connection string, database availability, network access, and credentials. The connection string was not saved.`);
    }
    return;
  }

  let lastError = 'connection timeout';
  for (let attempt = 0; attempt < 30; attempt++) {
    lastError = await connectionErrorCode(url) ?? '';
    if (!lastError) return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`The local PostgreSQL container did not become ready (${lastError}). Check Docker output and port ${new URL(url).port}; setup did not remove its data volume.`);
}

async function runMigrations(url) {
  process.env.DATABASE_URL = url;
  const result = spawnSync(process.execPath, ['scripts/migrate.mjs'], { stdio: 'inherit' });
  if (result.error) throw new Error(`Could not start the migration script: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`Database migrations failed with exit code ${result.status ?? 'unknown'}. The configuration was saved; correct the database issue and rerun pnpm db:migrate.`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg === '--help' || arg === '-h')) {
    usage();
    return;
  }
  if (args.length) throw new Error('This wizard does not accept command-line options other than --help.');
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('Setup requires an interactive terminal. Run pnpm run setup in a terminal, or configure DATABASE_URL and SESSION_SECRET in .env.local and run pnpm db:migrate.');
  }

  console.log('Goldfish Studio setup');
  console.log('Choose how this development copy will connect to PostgreSQL:');
  console.log('  1. Start a local PostgreSQL container with Docker Compose');
  console.log('  2. Use an existing PostgreSQL database (local, Neon, or another provider)');
  console.log('  3. Show manual setup instructions');
  const choice = (await prompt('Selection [1]: ')).trim() || '1';

  if (choice === '3') {
    showManualInstructions();
    return;
  }
  if (choice !== '1' && choice !== '2') throw new Error('Choose 1, 2, or 3.');

  const environment = await readEnvironment();
  const updates = {};
  let url;
  let local = choice === '1';

  if (local) {
    dockerAvailable();
    const settings = localDatabaseSettings(environment);
    url = settings.url;
    updates.GOLDFISH_LOCAL_DB_PASSWORD = settings.password;
    updates.GOLDFISH_LOCAL_DB_PORT = settings.port;
  } else {
    showNeonInstructions();
    const entered = (await promptHidden('PostgreSQL connection string (input hidden): ')).trim();
    url = validateDatabaseUrl(entered);
  }

  assertShellDatabaseMatches(url);
  await confirmDatabaseReplacement(environment, url);
  await chooseSessionSecret(environment, updates);
  if (!local) {
    console.log('Checking the PostgreSQL connection...');
    await verifyConnection(url);
  }
  updates.DATABASE_URL = url;
  await writeEnvironment(updateEnvText(environment.localText, updates));

  if (local) {
    console.log('Starting the local PostgreSQL container...');
    const written = await readFile(ENV_LOCAL, 'utf8');
    environment.local = parseEnvText(written);
    startLocalDatabase(environment);
  }

  if (local) {
    console.log('Checking the PostgreSQL connection...');
    await verifyConnection(url, true);
  }
  console.log(`Configuration saved to ${ENV_LOCAL}. Secret values were not printed.`);

  const shouldMigrate = await confirm(
    local
      ? 'Apply Goldfish migrations to the local database now?'
      : 'Apply Goldfish migrations to this database now? Use only a dedicated Goldfish database.',
    local,
  );
  if (shouldMigrate) {
    console.log('Applying migrations...');
    await runMigrations(url);
  }

  console.log('');
  if (!shouldMigrate) console.log('To finish database setup, run: pnpm db:migrate');
  console.log('Start Goldfish with: pnpm dev');
  console.log('Then open: http://localhost:3000/install');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(`\nSetup stopped: ${error.message}`);
    process.exitCode = 1;
  });
}
