// Builds single-file copies of each page in dist/, with patterns.js inlined.
// Use dist/ where a host takes one HTML page at a time (Go High Level custom code).
// Optional links.json rewrites the links between pages, for hosts with their own URLs:
//   {"index.html": "/companion", "present.html": "/presentation", "cards.html": "/pattern-cards"}
// Run: node build.mjs
import {readFileSync, writeFileSync, mkdirSync, existsSync} from 'node:fs';

const pages = ['index.html', 'present.html', 'cards.html'];
const patterns = readFileSync('patterns.js', 'utf8').replace(/<\/script/gi, '<\\/script');
const links = existsSync('links.json') ? JSON.parse(readFileSync('links.json', 'utf8')) : {};
const tag = '<script src="patterns.js"></script>';

mkdirSync('dist', {recursive: true});
for (const page of pages) {
  let html = readFileSync(page, 'utf8');
  if (!html.includes(tag)) throw new Error(`${page}: patterns.js tag not found`);
  html = html.replace(tag, `<script>\n${patterns}\n</script>`);
  for (const [from, to] of Object.entries(links)) html = html.split(`href="${from}"`).join(`href="${to}"`);
  writeFileSync(`dist/${page}`, html);
  console.log(`dist/${page}`);
}
