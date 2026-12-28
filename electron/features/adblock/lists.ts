import { Config, FiltersEngine, parseFilters, Request } from '@ghostery/adblocker';
import { readFile, rename, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';

const LISTS = ['easylist', 'easyprivacy'];
const DAY = 86_400_000;
const cacheFile = (profile: string) => join(profile, 'adblock.bin');

async function download(name: string) {
  const response = await fetch(`https://easylist.to/easylist/${name}.txt`, {
    redirect: 'error', signal: AbortSignal.timeout(30_000)
  });
  if (!response.ok || !response.body) throw new Error(`Cannot update ${name}`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 10_000_000) throw new Error('Filter list too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function compileLists(remote: boolean) {
  const lists = await Promise.all(LISTS.map(async name => {
    const text = remote ? await download(name)
      : gunzipSync(await readFile(join(__dirname, '../../../../filters', name + '.txt.gz'))).toString('utf8');
    if (!text.startsWith('[Adblock Plus ') || !text.toLowerCase().includes(`! title: ${name}\n`) || text.length < 500_000) {
      throw new Error(`Invalid ${name} filter list`);
    }
    return text;
  }));
  // Subscriptions may hide elements, but only Havril ships code and CSS declarations.
  const config = new Config({ loadExtendedSelectors: false, integrityCheck: true });
  const rules = parseFilters(lists.join('\n'), config);
  const cosmeticFilters = rules.cosmeticFilters.filter(rule => !rule.isScriptInject() && !rule.hasCustomStyle()
    && !/[{}]|@import|\/\*/i.test(rule.getSelector()));
  const engine = new FiltersEngine({ ...rules, cosmeticFilters, config });
  for (const url of ['https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js', 'https://www.google-analytics.com/analytics.js']) {
    if (!engine.match(Request.fromRawDetails({ url, type: 'script', sourceUrl: 'https://example.org/' })).match) {
      throw new Error('Incomplete ad or tracking filters');
    }
  }
  return engine.serialize();
}

// Parsing the two lists takes much longer than restoring the compiled engine. Keep it off Electron's UI thread.
if (!isMainThread && workerData?.compileAdBlock) {
  void compileLists(workerData.remote).then(bytes => parentPort!.postMessage(bytes));
}

async function compile(profile: string, remote: boolean) {
  const bytes = await new Promise<Uint8Array>((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: { compileAdBlock: true, remote } });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', () => reject(new Error('Filter worker exited without a result')));
  });
  const engine = FiltersEngine.deserialize(bytes);
  const file = cacheFile(profile);
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, bytes, { mode: 0o600 });
    // The bundled lists may be older than the installation. Refresh them on the first online run.
    if (!remote) await utimes(temporary, new Date(), new Date(0));
    await rename(temporary, file);
  } catch (error) {
    console.warn('Could not cache ad filters', error);
  }
  return engine;
}

export async function loadFilters(profile: string) {
  try {
    const bytes = await readFile(cacheFile(profile));
    return FiltersEngine.deserialize(bytes);
  } catch {
    return compile(profile, false);
  }
}

/** Update only from the fixed list endpoints, without cookies, browsing URLs or a Space's session. */
export function keepFiltersCurrent(profile: string, enabled: () => boolean, replace: (engine: FiltersEngine) => void) {
  const check = async () => {
    if (!enabled()) return;
    const modified = await stat(cacheFile(profile)).then(info => info.mtimeMs, () => 0);
    if (Date.now() - modified < 4 * DAY) return;
    try {
      replace(await compile(profile, true));
    } catch (error) {
      console.warn('Keeping the previous ad filters', error);
    }
  };
  setTimeout(check, 15_000).unref();
  setInterval(check, 12 * 60 * 60_000).unref();
}
