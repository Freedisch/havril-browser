import { webOrigin } from '../../../shared/credentials';
import type { ImportedLogin } from '../../db/vault';

/** RFC 4180 CSV: quoted fields may hold commas, quotes ("") and line breaks. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const input = text.replace(/^\uFEFF/, '');
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (quoted) {
      if (char === '"' && input[index + 1] === '"') { field += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field === '') quoted = true;
    else if (char === ',') { row.push(field); field = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[index + 1] === '\n') index += 1;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += char;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ''));
}

// Column names used by the exports of Chrome and other Chromium browsers, Safari and the Passwords app, Firefox,
// 1Password, Bitwarden, Dashlane, LastPass, Proton Pass, NordPass and KeePassXC.
const COLUMNS = {
  url: ['url', 'login_uri', 'website', 'web site', 'login url', 'uri', 'urls', 'origin', 'hostname'],
  username: ['username', 'login_username', 'login', 'user name', 'user', 'email', 'login name', 'e-mail'],
  password: ['password', 'login_password'],
  title: ['name', 'title'],
  type: ['type'],
  created: ['timecreated', 'createtime', 'created'],
  updated: ['timepasswordchanged', 'modifytime', 'last modified', 'modified']
} as const;

function timeOf(value: string | undefined) {
  if (!value) return undefined;
  const number = Number(value);
  // Firefox writes milliseconds, Proton Pass seconds.
  if (Number.isFinite(number) && number > 0) return number < 1e11 ? number * 1000 : number;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed;
}

/**
 * Reads a password export. Rows without a web address or a password are skipped, as are other kinds of item, such as
 * notes or cards, in exports that mix them.
 */
export function loginsFromCsv(text: string) {
  const [header, ...rows] = parseCsv(text);
  if (!header) throw new Error('This file is empty');
  const names = header.map((name) => name.trim().toLowerCase());
  const column = (choices: readonly string[]) => choices.map((choice) => names.indexOf(choice)).find((index) => index >= 0);
  const url = column(COLUMNS.url);
  const password = column(COLUMNS.password);
  if (url === undefined || password === undefined) {
    throw new Error('This file has no website and password columns. Export passwords as CSV from your browser or password manager.');
  }
  const username = column(COLUMNS.username);
  const title = column(COLUMNS.title);
  const type = column(COLUMNS.type);
  const created = column(COLUMNS.created);
  const updated = column(COLUMNS.updated);

  const logins: ImportedLogin[] = [];
  let skipped = 0;
  for (const cells of rows) {
    const cell = (index: number | undefined) => index === undefined ? '' : (cells[index] ?? '');
    const kind = cell(type).trim().toLowerCase();
    if (kind && !['login', 'password', '1'].includes(kind)) { skipped += 1; continue; }
    // Bitwarden puts several addresses in one cell, separated by commas.
    const origins = [...new Set(cell(url).split(/[,\n]/).map(webOrigin).filter((origin): origin is string => Boolean(origin)))];
    const secret = cell(password);
    if (!origins.length || !secret) { skipped += 1; continue; }
    for (const origin of origins) {
      logins.push({
        origin, username: cell(username).trim(), password: secret, title: cell(title).trim() || undefined,
        createdAt: timeOf(cell(created)), updatedAt: timeOf(cell(updated)) ?? timeOf(cell(created))
      });
    }
  }
  return { logins, skipped };
}
