import { writeFileSync } from 'node:fs';
import { createApp } from '../src/app.js';
import { buildOpenApi } from '../src/openapi/openapi.js';

const out = process.argv[2] || 'openapi.json';
writeFileSync(out, JSON.stringify(buildOpenApi(createApp()), null, 2) + '\n');
console.log(`Đã ghi ${out}`);
process.exit(0);
