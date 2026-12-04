// Packed entry: p.bin is this solver's own source (JavaScript, types
// stripped) compressed with Brotli. The stub decompresses it in memory
// and imports it as a data: module. No network, no external files.
import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
const js = brotliDecompressSync(readFileSync(new URL('./p.bin', import.meta.url))).toString('utf8');
await import('data:text/javascript;base64,' + Buffer.from(js, 'utf8').toString('base64'));
