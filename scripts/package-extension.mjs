import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const EXT_DIR = path.join(ROOT_DIR, 'chrome-extension');
const ZIP_PATH = path.join(ROOT_DIR, 'buywise-chrome-extension.zip');

function fail(message) {
  console.error(`[package-extension] ERROR: ${message}`);
  process.exit(1);
}

function collectReferencedAssets(filePath, outSet) {
  const content = fs.readFileSync(filePath, 'utf8');
  const assetRegex = /(?:\.\/|\/)?(assets\/[A-Za-z0-9._-]+\.(?:js|mjs|css|png|jpg|jpeg|svg|webp|woff2?))/g;
  let match;
  while ((match = assetRegex.exec(content)) !== null) {
    outSet.add(match[1]);
  }
}

if (!fs.existsSync(DIST_DIR)) {
  fail('dist/ directory not found. Run "vite build" first.');
}

// 1. Recreate clean chrome-extension/ folder
fs.rmSync(EXT_DIR, {recursive: true, force: true});
fs.mkdirSync(EXT_DIR, {recursive: true});

const requiredTopLevel = ['manifest.json', 'sidepanel.html', 'background.js'];
for (const entry of requiredTopLevel) {
  const src = path.join(DIST_DIR, entry);
  if (!fs.existsSync(src)) {
    fail(`Missing required build artifact: dist/${entry}`);
  }
  fs.copyFileSync(src, path.join(EXT_DIR, entry));
}

// 2. Copy icons/
const iconsSrc = path.join(DIST_DIR, 'icons');
if (!fs.existsSync(iconsSrc)) {
  fail('Missing dist/icons directory.');
}
fs.cpSync(iconsSrc, path.join(EXT_DIR, 'icons'), {recursive: true});

// 3. Copy only assets referenced by sidepanel.html & background.js (transitively)
const neededAssets = new Set();
const visitedAssets = new Set();
collectReferencedAssets(path.join(EXT_DIR, 'sidepanel.html'), neededAssets);
collectReferencedAssets(path.join(EXT_DIR, 'background.js'), neededAssets);

while (true) {
  const pending = [...neededAssets].filter((a) => !visitedAssets.has(a));
  if (pending.length === 0) break;
  for (const rel of pending) {
    visitedAssets.add(rel);
    const src = path.join(DIST_DIR, rel);
    if (!fs.existsSync(src)) {
      fail(`Referenced asset missing in dist/: ${rel}`);
    }
    const dest = path.join(EXT_DIR, rel);
    fs.mkdirSync(path.dirname(dest), {recursive: true});
    fs.copyFileSync(src, dest);
    if (rel.endsWith('.js') || rel.endsWith('.mjs') || rel.endsWith('.css')) {
      collectReferencedAssets(dest, neededAssets);
    }
  }
}

// 4. Validate manifest.json structure and all referenced files
const manifestPath = path.join(EXT_DIR, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

if (manifest.manifest_version !== 3) {
  fail(`Expected manifest_version 3, got ${manifest.manifest_version}`);
}

const manifestFiles = [];
if (manifest.icons) manifestFiles.push(...Object.values(manifest.icons));
if (manifest.action?.default_icon) manifestFiles.push(...Object.values(manifest.action.default_icon));
if (manifest.side_panel?.default_path) manifestFiles.push(manifest.side_panel.default_path);
if (manifest.background?.service_worker) manifestFiles.push(manifest.background.service_worker);
if (Array.isArray(manifest.content_scripts)) {
  for (const cs of manifest.content_scripts) {
    if (Array.isArray(cs.js)) manifestFiles.push(...cs.js);
    if (Array.isArray(cs.css)) manifestFiles.push(...cs.css);
  }
}

for (const rel of new Set(manifestFiles)) {
  if (typeof rel !== 'string' || !fs.existsSync(path.join(EXT_DIR, rel))) {
    fail(`Manifest references missing file inside chrome-extension/: ${rel}`);
  }
}

if (!Array.isArray(manifest.permissions) || !manifest.permissions.includes('storage')) {
  fail('Manifest must include "storage" permission for local Gemini API key storage.');
}
if (
  !Array.isArray(manifest.host_permissions) ||
  !manifest.host_permissions.includes('https://generativelanguage.googleapis.com/*')
) {
  fail(
    'Manifest must include "https://generativelanguage.googleapis.com/*" in host_permissions.'
  );
}

// 5. Security & offline-bundle audit (no API keys, no @google/genai import, no remote executable scripts)
const scanTargets = [];
function walk(dir) {
  for (const item of fs.readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) walk(full);
    else scanTargets.push(full);
  }
}
walk(EXT_DIR);

for (const file of scanTargets) {
  if (!/\.(html|js|mjs|css|json)$/i.test(file)) continue;
  const text = fs.readFileSync(file, 'utf8');
  const rel = path.relative(ROOT_DIR, file);

  if (/AIza[0-9A-Za-z_-]{30,}/.test(text)) {
    fail(`Potential Google API key found in ${rel}`);
  }
  if (/["']GEMINI_API_KEY["']\s*:/.test(text)) {
    fail(`GEMINI_API_KEY literal property found in ${rel}`);
  }
  if (/from\s+["']@google\/genai["']|import\(["']@google\/genai["']\)/.test(text)) {
    fail(`@google/genai SDK import leaked into ${rel}`);
  }
  if (file.endsWith('.html')) {
    if (/<script[^>]+src=["']https?:\/\//i.test(text)) {
      fail(`Remote executable <script> found in ${rel}`);
    }
    if (/(?:src|href)=["']\/assets\//i.test(text)) {
      fail(`Absolute /assets/ path found in ${rel}; use relative ./assets/ paths.`);
    }
  }
}

// 6. Create buywise-chrome-extension.zip containing the chrome-extension/ folder
fs.rmSync(ZIP_PATH, {force: true});
let zipToolUsed = null;
try {
  execFileSync('zip', ['-r', '-q', ZIP_PATH, 'chrome-extension'], {cwd: ROOT_DIR});
  zipToolUsed = 'zip';
} catch {
  try {
    execFileSync(
      'python3',
      [
        '-c',
        [
          'import os, sys, zipfile',
          'zip_path, folder = sys.argv[1], sys.argv[2]',
          'with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:',
          '    for root, _, files in os.walk(folder):',
          '        for name in sorted(files):',
          '            full = os.path.join(root, name)',
          '            zf.write(full, full)',
        ].join('\n'),
        ZIP_PATH,
        'chrome-extension',
      ],
      {cwd: ROOT_DIR}
    );
    zipToolUsed = 'python3-zipfile';
  } catch (err) {
    fail(`Could not create ZIP archive (neither "zip" nor "python3" available): ${err.message}`);
  }
}

if (!fs.existsSync(ZIP_PATH)) {
  fail('ZIP archive was not created.');
}

const zipStats = fs.statSync(ZIP_PATH);
console.log(
  `[package-extension] Built chrome-extension/ (${scanTargets.length} files, manifest OK, security audit PASSED) and buywise-chrome-extension.zip (${zipStats.size} bytes via ${zipToolUsed}).`
);
