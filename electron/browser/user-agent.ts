import type { Session, WebContents } from 'electron';

/** Keep Chromium's platform and major version, using its reduced desktop user agent for web pages. */
export function chromiumUserAgent(original: string) {
  return original.replace(/ (?:Havril|Electron)\/\S+/g, '').replace(/ Chrome\/(\d+)\.\d+\.\d+\.\d+\b/, ' Chrome/$1.0.0.0');
}

/** Send the browser locale with a language fallback, without disclosing the full system language list. */
export function acceptLanguages(locale: string) {
  const [language] = locale.split('-');
  return language === locale ? locale : `${locale},${language}`;
}

interface UserAgentData {
  brands: Array<{ brand: string; version: string }>;
  mobile: boolean;
  platform: string;
}

/** Read the three default client hints from Chromium in Havril's own window, before restoring any tabs. */
export async function readClientHints(shell: WebContents) {
  const data: UserAgentData | undefined = await shell.executeJavaScriptInIsolatedWorld(1001, [
    { code: 'navigator.userAgentData?.toJSON()' }
  ]).catch(() => undefined);
  if (!data?.brands.length || !data.platform) return;
  return {
    'Sec-CH-UA': data.brands.map(({ brand, version }) => `${JSON.stringify(brand)};v=${JSON.stringify(version)}`).join(', '),
    'Sec-CH-UA-Mobile': data.mobile ? '?1' : '?0',
    'Sec-CH-UA-Platform': JSON.stringify(data.platform)
  };
}

export type ClientHints = Awaited<ReturnType<typeof readClientHints>>;

export function configureBrowserSession(session: Session, locale: string, hints: ClientHints) {
  const userAgent = session.getUserAgent();
  session.setUserAgent(userAgent, acceptLanguages(locale));
  if (!hints) return;

  // Electron sends the hints on fetches but omits them on top-level navigations. Leave subframes,
  // subresources, DevTools overrides and any hints Chromium already supplied alone.
  session.webRequest.onBeforeSendHeaders({
    types: ['mainFrame'], urls: ['https://*/*', 'http://localhost/*', 'http://127.0.0.1/*', 'http://[::1]/*']
  }, ({ requestHeaders }, done) => {
    const keys = Object.keys(requestHeaders);
    const ua = keys.find(key => key.toLowerCase() === 'user-agent');
    if (!ua || requestHeaders[ua] !== userAgent || keys.some(key => /^sec-ch-ua(?:-|$)/i.test(key))) return done({});
    done({ requestHeaders: { ...requestHeaders, ...hints } });
  });
}
