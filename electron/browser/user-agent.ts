/** Keep Chromium's platform and major version, using its reduced desktop user agent for web pages. */
export function chromiumUserAgent(original: string) {
  return original.replace(/ (?:Havril|Electron)\/\S+/g, '').replace(/ Chrome\/(\d+)\.\d+\.\d+\.\d+\b/, ' Chrome/$1.0.0.0');
}
