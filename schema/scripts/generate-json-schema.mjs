/* global console */
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serializeContentJsonSchema } from '../dist/json-schema.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const outPath = resolve(__dirname, '..', 'content.schema.json');

const json = serializeContentJsonSchema();
writeFileSync(outPath, json, 'utf8');
console.log(`Generated JSON Schema: ${outPath} (${json.length} bytes)`);
