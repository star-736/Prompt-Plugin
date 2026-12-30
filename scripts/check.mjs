import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { EXTENSION_PATHS } from '../dist/platform/extension-paths.js';

const root = fileURLToPath(new URL('../', import.meta.url));

function filesIn(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? filesIn(path) : [path];
  }).sort();
}

function requireFile(path, owner) {
  assert.ok(existsSync(path), `${owner}: missing local resource ${path}`);
}

const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
assert.equal(manifest.background.service_worker, EXTENSION_PATHS.background);
assert.equal(manifest.side_panel?.default_path ?? manifest.action.default_popup, EXTENSION_PATHS.popup);
for (const path of [...Object.values(EXTENSION_PATHS), ...Object.values(manifest.icons)]) {
  requireFile(join(root, path), 'manifest / extension paths');
}

const files = ['src', 'dist', 'test', 'scripts'].flatMap((directory) => filesIn(join(root, directory)));
const sourceRoot = join(root, 'src');
const outputRoot = join(root, 'dist');
const sourceFiles = filesIn(sourceRoot);
const sources = sourceFiles.filter((path) => extname(path) === '.ts' && !path.endsWith('.d.ts'));
assert.ok(sources.length > 0, 'Expected TypeScript application sources.');
for (const path of sources) requireFile(join(outputRoot, relative(sourceRoot, path).replace(/\.ts$/, '.js')), path);
assert.ok(!sourceFiles.some((path) => ['.js', '.mjs'].includes(extname(path))), 'Application source must be TypeScript.');
// Dynamic registration requires classic scripts, even though other entries use ESM.
for (const classicScript of [EXTENSION_PATHS.palette, EXTENSION_PATHS.drawer]) {
  new Script(readFileSync(join(root, classicScript), 'utf8'), { filename: classicScript });
}

// Verify vendored runtime libraries exist and match locked npm packages when node_modules is installed.
const vendorPairs = [
  ['vendor/marked.js', 'node_modules/marked/lib/marked.esm.js', 'vendor/marked.LICENSE'],
  ['vendor/dompurify.js', 'node_modules/dompurify/dist/purify.es.mjs', 'vendor/dompurify.LICENSE']
];
const normalizeEol = (text) => text.replace(/\r\n/g, '\n');
for (const [vendored, upstream, license] of vendorPairs) {
  requireFile(join(root, vendored), 'vendor runtime');
  requireFile(join(root, license), 'vendor license');
  if (existsSync(join(root, upstream))) {
    assert.equal(
      normalizeEol(readFileSync(join(root, vendored), 'utf8')),
      normalizeEol(readFileSync(join(root, upstream), 'utf8')),
      `${vendored} is out of sync with ${upstream}`
    );
  }
}

// Enforce static architecture, type-safety, and storage-boundary rules on TypeScript sources.
const runtimeGraph = new Map();
for (const path of sources) {
  const rel = relative(sourceRoot, path).replace(/\\/g, '/');
  const layer = rel.split('/')[0];
  const source = readFileSync(path, 'utf8');

  assert.ok(!/@ts-(?:nocheck|ignore)\b/.test(source), `${rel}: @ts-nocheck / @ts-ignore is forbidden`);

  if (rel !== 'platform/database-storage.ts') {
    const directDbWrite = /\.(?:set|remove)\s*\([^)]*(?:APP_STORAGE_KEY|['"]futurecontext\.v1['"])/s;
    assert.ok(!directDbWrite.test(source), `${rel}: direct write/remove to database storage key is forbidden; use saveDatabase() or applyDatabaseChange()`);
  }

  if (layer === 'core' && rel !== 'core/store.ts') {
    for (const forbiddenGlobal of ['chrome.', 'document.', 'window.']) {
      assert.ok(!source.includes(forbiddenGlobal), `${rel}: core module must not reference ${forbiddenGlobal}`);
    }
  }

  const runtimeTargets = [];
  for (const match of source.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?!type\b)[\s\S]*?\bfrom\s+["'](\.[^"']+)["']/g)) {
    const targetPath = resolve(dirname(path), match[1]).replace(/\.js$/, '.ts');
    const targetRel = relative(sourceRoot, targetPath).replace(/\\/g, '/');
    if (targetRel.startsWith('..')) continue;
    runtimeTargets.push(targetRel);
    const targetLayer = targetRel.split('/')[0];
    if (layer === 'core' && rel !== 'core/store.ts') {
      assert.ok(!['platform', 'ui', 'background'].includes(targetLayer), `${rel}: core module must not depend on ${targetLayer} (${targetRel})`);
    }
    if (layer === 'platform' || layer === 'features') {
      assert.ok(!['ui', 'background'].includes(targetLayer), `${rel}: ${layer} module must not depend on ${targetLayer} (${targetRel})`);
    }
  }
  runtimeGraph.set(rel, runtimeTargets);
}

const visiting = new Set();
const visited = new Set();
function detectCycle(node, stack) {
  if (visiting.has(node)) {
    const cycle = [...stack.slice(stack.indexOf(node)), node].join(' -> ');
    assert.fail(`Runtime circular dependency detected: ${cycle}`);
  }
  if (visited.has(node)) return;
  visiting.add(node);
  for (const next of runtimeGraph.get(node) ?? []) detectCycle(next, [...stack, node]);
  visiting.delete(node);
  visited.add(node);
}
for (const node of runtimeGraph.keys()) detectCycle(node, []);

for (const [page, entry] of [[EXTENSION_PATHS.popup, 'dist/ui/popup/popup.js'], [EXTENSION_PATHS.deliver, 'dist/ui/deliver/deliver.js']]) {
  const html = readFileSync(join(root, page), 'utf8');
  const modules = [...html.matchAll(/<script\b[^>]*type=["']module["'][^>]*src=["']([^"']+)["']/g)];
  assert.equal(modules.length, 1, `${page}: expected one compiled module entry`);
  assert.equal(resolve(dirname(join(root, page)), modules[0][1]), join(root, entry));
}
let scripts = 0;
for (const path of files) {
  const extension = extname(path);
  if (!['.js', '.mjs', '.html', '.css'].includes(extension)) continue;
  const source = readFileSync(path, 'utf8');
  if (extension === '.html' || extension === '.css') {
    const attrPattern = extension === '.html'
      ? /(?:src|href)=["']([^"']+)["']/g
      : /url\(\s*["']?([^"')]+)["']?\s*\)/g;
    for (const match of source.matchAll(attrPattern)) {
      const ref = match[1].trim();
      assert.ok(!/^(?:https?:|\/\/)/i.test(ref), `${path}: external runtime CDN resource is forbidden (${ref})`);
      if (!/^(?:[a-z]+:|#)/i.test(ref)) requireFile(resolve(dirname(path), ref), path);
    }
    continue;
  }
  const result = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8' });
  if (result.status !== 0) {
    process.stderr.write(result.stderr || result.error?.message || `Unable to check ${path}\n`);
    process.exit(1);
  }
  scripts += 1;
  for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.[^"']+)["']/g)) {
    requireFile(resolve(dirname(path), match[1]), path);
  }
}

console.log(`Checked ${sources.length} TypeScript sources, ${scripts} JavaScript files, manifest entries, and local module/page resources.`);
