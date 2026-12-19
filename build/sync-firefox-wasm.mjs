// Copies pvac-rs/pkg/{pvac_rs.js,pvac_rs_bg.wasm} into build/pvac-single/, where vite.config.firefox.js
// picks them up and swaps them into dist-firefox/. We keep them in a separate staging dir (not
// public/) so the Chrome build keeps shipping the THREADED artifacts unchanged.
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { copyFileSync, existsSync, mkdirSync, statSync, readFileSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const PKG = resolve(ROOT, '..', 'pvac-rs', 'pkg');
const STAGE = resolve(ROOT, 'build/pvac-single');

const FILES = ['pvac_rs.js', 'pvac_rs_bg.wasm'];

if (!existsSync(PKG)) {
  console.error(`ERROR: ${PKG} not found. Build the non-threaded WASM first:`);
  console.error('  cd ../pvac-rs && ./build-wasm.sh --no-copy --no-opt');
  process.exit(1);
}

const glue = readFileSync(resolve(PKG, 'pvac_rs.js'), 'utf8');
const wasm = new WebAssembly.Module(readFileSync(resolve(PKG, 'pvac_rs_bg.wasm')));
const exports = WebAssembly.Module.exports(wasm).map((entry) => entry.name);
if (glue.includes('initThreadPool') || !glue.includes('historicalOwnerDisplay') ||
    exports.includes('initThreadPool') || !exports.includes('pvaccontext_historicalOwnerDisplay')) {
  throw new Error('Rebuild the single-threaded pvac-rs 0.3.2 package before syncing Firefox');
}
mkdirSync(STAGE, { recursive: true });

for (const f of FILES) {
  const src = resolve(PKG, f);
  if (!existsSync(src)) {
    console.error(`ERROR: ${src} missing - did build-wasm.sh (non-threaded) succeed?`);
    process.exit(1);
  }
  const dst = resolve(STAGE, f);
  copyFileSync(src, dst);
  console.log(`  ${f}  (${(statSync(dst).size / 1024).toFixed(0)} KB)  -> build/pvac-single/`);
}
