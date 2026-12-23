// Serves the repository's root, for the fixture page.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
const root = new URL('..', import.meta.url);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript' };
createServer(async (q, r) => {
  try {
    const path = new URL(q.url, 'http://x').pathname;
    r.setHeader('content-type', TYPES[extname(path)] ?? 'text/plain');
    r.end(await readFile(new URL(`.${path}`, root)));
  } catch {
    r.statusCode = 404;
    r.end();
  }
}).listen(Number(process.env.PORT ?? 5399));
