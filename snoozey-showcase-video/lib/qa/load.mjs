// load.mjs: load the harness with a friendly message when `npm install` hasn't been run yet.
//
//   import { loadHarness } from '../lib/qa/load.mjs';
//   const h = await loadHarness();
//
// QA_KIT=/path/to/harness.mjs swaps in another harness with the same exports.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export async function loadHarness() {
  const target = process.env.QA_KIT ? pathToFileURL(path.resolve(process.env.QA_KIT)).href : new URL('./harness.mjs', import.meta.url).href;
  try {
    return await import(target);
  } catch (e) {
    if (e && (e.code === 'ERR_MODULE_NOT_FOUND' || /Cannot find (package|module)/.test(String(e.message)))) {
      console.error(`Missing Node packages for the QA helpers. Run this once, then try again:\n  cd "${HERE}" && npm install`);
      process.exit(1);
    }
    throw e;
  }
}
