import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));

test('package manifest exports, files, icon, locales, and client entry are self-contained', () => {
  const pkg = readJson('package.json');
  assert.equal(pkg.name, 'dsh-retry-all');
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(pkg.dsh.client.platform, 'web');
  assert.equal(pkg.exports['./client'], './client.js');
  assert.equal(pkg.engines, undefined);
  assert.equal(pkg.peerDependencies, undefined);
  assert.equal(pkg.dependencies, undefined);

  for (const target of Object.values(pkg.exports)) {
    const literal = target.replace(/\*/g, 'zh');
    assert.ok(fs.existsSync(path.join(root, literal)), `missing export target ${literal}`);
  }
  for (const file of ['index.js', 'client.js', 'src/state.js', 'src/execute.js', 'src/schema.js', 'cordis.patch.yml', 'icon.svg']) {
    assert.ok(fs.existsSync(path.join(root, file)), `missing runtime file ${file}`);
  }

  const icon = fs.readFileSync(path.join(root, 'icon.svg'), 'utf8');
  assert.ok(icon.startsWith('<svg'));
  assert.ok(Buffer.byteLength(icon) < 256 * 1024);
  assert.doesNotMatch(icon, /<script|<style|<image|foreignObject|\son\w+=/i);

  for (const locale of ['en', 'zh']) {
    const meta = readJson(`locale/${locale}.json`).meta;
    assert.equal(typeof meta.title, 'string');
    assert.equal(typeof meta.description, 'string');
    assert.equal(meta.detail, undefined);
  }

  const client = fs.readFileSync(path.join(root, 'client.js'), 'utf8');
  assert.doesNotMatch(client, /from\s+['"]@deepseek-ai|import\s*\(/);
  assert.doesNotMatch(client, /document\.body|innerHTML|querySelector/);
});
