import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { english, englishPatterns } from '../public/translations.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const normalize = (text) => text.replaceAll('&amp;', '&').replace(/\s+/g, ' ').trim();
const translated = (text) => text in english || englishPatterns.some(([expression]) => expression.test(text));

async function files(directory, extension) {
  const names = (await readdir(path.join(root, directory))).filter((name) => name.endsWith(extension));
  return Promise.all(names.map(async (name) => [name, await readFile(path.join(root, directory, name), 'utf8')]));
}

test('every French text in the pages has an English version', async () => {
  const missing = [];
  for (const [name, source] of [...await files('.', '.html'), ...await files('public', '.html')]) {
    const page = source
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(\w+)([^>]*data-(?:template|lang-switch)[^>]*)>[^<]*</g, '<$1$2><');
    const texts = page.replace(/<[^>]*>/g, '\n').split('\n');
    for (const [, value] of page.matchAll(/\s(?:aria-label|alt|placeholder|title|data-template)="([^"]*)"/g)) texts.push(value);
    for (const [, value] of page.matchAll(/<meta (?:name="description"|property="og:(?:title|description)") content="([^"]*)"/g)) texts.push(value);
    for (const text of texts.map(normalize)) {
      if (!/\p{L}/u.test(text) || text.startsWith('View this site') || /^(?:V|V0!|DM1XX|V0!DM1XX)$/.test(text)) continue;
      if (!translated(text)) missing.push(`${name}: ${text}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('every message shown by the scripts and the server has an English version', async () => {
  const missing = [];
  const check = (name, text) => { if (!translated(text)) missing.push(`${name}: ${text}`); };
  for (const [name, source] of await files('public', '.js')) {
    if (name === 'translations.js') continue;
    for (const [call] of source.matchAll(/\bt\((?:[^()'`]|'[^']*')*\)/g)) {
      const argument = call.replace(/,\s*\{[\s\S]*$/, '');
      for (const [, text] of argument.matchAll(/'([^']+)'/g)) check(name, text);
    }
    for (const [, text] of source.matchAll(/(?:setNotice|showNotice|showError|setAvatarDialogStatus)\((?:\w+, )?'([^']+)'/g)) check(name, text);
    for (const [, text] of source.matchAll(/new Error\([^'\n]*'([^']+)'/g)) check(name, text);
    for (const [, text] of source.matchAll(/setBusy\([\w.]+, true, '([^']+)'/g)) check(name, text);
  }
  for (const [name, source] of await files('src', '.mjs')) {
    for (const [, text] of source.matchAll(/new HttpError\(\s*[^,]+,\s*'[^']*',\s*'([^']*)'/g)) check(name, text);
  }
  assert.deepEqual(missing, []);
});

test('translations keep the same placeholders', () => {
  const names = (text) => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const [french, translation] of Object.entries(english)) {
    assert.deepEqual(names(translation), names(french), french);
    assert.ok(translation.trim(), french);
  }
});
