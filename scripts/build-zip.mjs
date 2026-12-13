import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const ZIP_PATH = path.join(DIST_DIR, 'reddit-clean-ui.zip');

// Explicit MV3 runtime payload so tests/, node_modules/, docs/, and dev tooling are always excluded.
const RUNTIME_ENTRIES = [
  'manifest.json',
  'selectors.js',
  'content.js',
  'styles.css',
  'popup.html',
  'popup.js',
  'icons',
];

function collectRuntimeFiles(relPath, out = []) {
  const fullPath = path.join(ROOT, relPath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Missing required extension asset: ${relPath}`);
  }
  const stat = fs.statSync(fullPath);
  if (stat.isDirectory()) {
    for (const child of fs.readdirSync(fullPath).sort()) {
      if (child === '.DS_Store') continue;
      // SVG is the rasterization source only; the store zip ships the PNGs.
      if (child.toLowerCase().endsWith('.svg')) continue;
      collectRuntimeFiles(path.posix.join(relPath, child), out);
    }
  } else {
    out.push(relPath);
  }
  return out;
}

fs.mkdirSync(DIST_DIR, { recursive: true });
fs.rmSync(ZIP_PATH, { force: true });

const filesToPack = RUNTIME_ENTRIES.flatMap((entry) => collectRuntimeFiles(entry));
execFileSync('zip', ['-X', ZIP_PATH, ...filesToPack], { cwd: ROOT, stdio: 'pipe' });

const entries = execFileSync('unzip', ['-Z1', ZIP_PATH], { cwd: ROOT, encoding: 'utf8' })
  .trim()
  .split('\n')
  .filter(Boolean);

for (const entry of entries) {
  if (entry.startsWith('tests/') || entry.startsWith('node_modules/') || entry.includes('package.json') || entry.toLowerCase().endsWith('.svg') || entry.toLowerCase().endsWith('.md')) {
    throw new Error(`Disallowed dev file leaked into extension zip: ${entry}`);
  }
}

console.log(`Built ${path.relative(ROOT, ZIP_PATH)} (${entries.length} runtime files; tests/ & node_modules/ excluded).`);
