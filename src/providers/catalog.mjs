// An explicit query keeps the installed JS facade usable without a running asset server.
export async function getCapabilities() {
  const url = new URL('./capabilities.json', import.meta.url);
  if (url.protocol === 'file:' && typeof process !== 'undefined' && process.versions?.node) {
    const { readFile } = await import('node:fs/promises');
    return JSON.parse(await readFile(url, 'utf8'));
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error('Cannot load the provider capability catalog');
  return response.json();
}
