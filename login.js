#!/usr/bin/env bun
import { launch } from './browser.js';

const context = await launch({ headless: false });
try {
  const page = context.pages()[0] || await context.newPage();
  await page.goto('https://www.linkedin.com/login', { waitUntil: 'domcontentloaded' });
  console.log('Sign in to LinkedIn in the browser. When the feed appears, press Enter here.');
  for await (const chunk of Bun.stdin.stream()) {
    if (chunk.includes(10) || chunk.includes(13)) break;
  }
  await page.goto('https://www.linkedin.com/feed/', { waitUntil: 'domcontentloaded' });
  console.log(/linkedin\.com\/feed/.test(page.url()) ? 'Session saved. Try bun run dry.' : 'Login incomplete. Retry bun run login.');
} finally {
  await context.close();
}
