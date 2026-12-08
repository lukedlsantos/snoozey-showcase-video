// validate-config.mjs: check a showcase config against the schema, without a browser.
//
// Usage:
//   node <skill>/scripts/validate-config.mjs [config.json]          check it (default: CONFIG or ./showcase.config.json)
//   node <skill>/scripts/validate-config.mjs [config.json] --shots  also print the edit as JSON (the default
//                                                                   edit when the config has no "shots"),
//                                                                   ready to paste into "shots" and adjust
// Exit codes: 0 valid (warnings may print), 1 invalid, 2 missing or unreadable file.
import fs from 'node:fs'; import path from 'node:path';
import { validate } from './config.mjs';
import { helpIfAsked } from './lib.mjs';

helpIfAsked(import.meta.url);
const args = process.argv.slice(2);
const file = path.resolve(args.find((a) => !a.startsWith('--')) || process.env.CONFIG || 'showcase.config.json');
if (!fs.existsSync(file)) { console.error(`No config at ${file}`); process.exit(2); }
let raw;
try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error(`${file} is not valid JSON: ${e.message}`); process.exit(2); }
const { errors, warnings, config } = validate(raw, { env: {} });
for (const w of warnings) console.error('warning:', w);
if (errors.length) { console.error(`INVALID ${file}\n- ${errors.join('\n- ')}`); process.exit(1); }
console.log(`OK ${file}: ${config.sections.length} sections, ${config.hovers.length} hovers, take ${config.timeline.end.toFixed(1)} s, ${config.shots.length} shots (${config.shotsFrom}), video ${config.duration.toFixed(1)} s`);
if (args.includes('--shots')) console.log('[\n' + config.shots.map((s) => '  ' + JSON.stringify(s)).join(',\n') + '\n]');
