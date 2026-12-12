import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = resolve(root, 'src');

async function* files(folder, suffix) {
  for (const item of await readdir(folder, { withFileTypes: true })) {
    const path = resolve(folder, item.name);
    if (item.isDirectory()) yield* files(path, suffix);
    else if (item.name.endsWith(suffix)) yield path;
  }
}

test('runtime imports stay within their domain and its shared dependencies', async () => {
  const dependencies = {
    map: ['map', 'shared', 'providers'],
    globe: ['globe', 'shared', 'providers'],
    scene: ['scene', 'shared', 'providers'],
    providers: ['providers', 'shared'],
    shared: ['shared'],
  };
  for await (const path of files(source, '.mjs')) {
    const owner = relative(source, path).split(sep)[0];
    if (owner === 'index.mjs') continue;
    assert.ok(Object.hasOwn(dependencies, owner), path);
    const text = await readFile(path, 'utf8');
    for (const [, request] of text.matchAll(/\b(?:from\s+|import\s*(?:\(\s*)?)['"](\.[^'"]+)['"]/g)) {
      const target = resolve(dirname(path), request);
      const destination = relative(source, target).split(sep)[0];
      assert.ok(dependencies[owner].includes(destination), path + ' imports ' + request);
      await readFile(target);
    }
  }
});

test('the documented JavaScript examples import existing public exports', async () => {
  for await (const file of files(resolve(root, 'references'), '.md')) {
    const markdown = await readFile(file, 'utf8');
    for (const [, names, path] of markdown.matchAll(
      /import\s*\{([^}]+)\}\s*from\s*['"](\.\/src\/[^'"]+)['"]/g
    )) {
      const entry = await import(new URL('../' + path, import.meta.url));
      for (const name of names.split(',')) {
        assert.ok(Object.hasOwn(entry, name.trim()), file + ' imports ' + name);
      }
    }
  }
});
