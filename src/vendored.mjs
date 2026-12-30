/* The files of MindBot (vendor/mindbot) that the page asks for: scripts from that one folder and its folder "c", nothing else.
   They are read from the disk each time and asked about again by the browser each time, so a replaced version counts at once. */
import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';

/* (a name of letters, digits, "_" and "-" before ".js": no way up, no other folder, nothing written in another way) */
const NAME = /^\/vendor\/mindbot\/((?:c\/)?[\w-]+\.js)$/;
/** The file for a path, { same } when the browser has this very one, or undefined. */
export async function vendored(path, had) {
  const name = NAME.exec(path)?.[1]; if (!name) return undefined;
  const file = new URL(`../vendor/mindbot/${name}`, import.meta.url); let body;
  /* (a link could lead elsewhere) */
  try { if (!(await lstat(file)).isFile()) return undefined; body = await readFile(file); } catch { return undefined; }
  const keep = { 'Cache-Control': 'private, no-cache', ETag: `"${createHash('sha256').update(body).digest('base64url')}"` };
  return had === keep.ETag ? { same: keep } : { type: 'text/javascript; charset=utf-8', body, ...keep };
}
