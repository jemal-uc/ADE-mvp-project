const { chromium } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

async function capture() {
  const outputDir = path.resolve(__dirname, '../screenshots');
  const artifactDir = 'C:/Users/berto/.gemini/antigravity/brain/0aba1ba6-d7ac-4342-ad3b-a7d822e97e5c/screenshots';

  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  console.log('Navigating to http://127.0.0.1:4627...');
  await page.goto('http://127.0.0.1:4627', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(4000);

  const canvasPath = path.join(outputDir, 'phase6a61-canvas-roster.png');
  await page.screenshot({ path: canvasPath });
  fs.copyFileSync(canvasPath, path.join(artifactDir, 'phase6a61-canvas-roster.png'));

  await browser.close();
  console.log('Unobstructed canvas & roster screenshot captured successfully!');
}

capture().catch((err) => {
  console.error('Capture error:', err);
  process.exit(1);
});
