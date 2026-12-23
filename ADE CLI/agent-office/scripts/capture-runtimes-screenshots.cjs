const { chromium } = require('@playwright/test');
const path = require('path');
const fs = require('fs');

async function capture() {
  const targetDir = 'C:\\Users\\berto\\.gemini\\antigravity\\brain\\0aba1ba6-d7ac-4342-ad3b-a7d822e97e5c\\screenshots';
  fs.mkdirSync(targetDir, { recursive: true });

  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  console.log('Navigating to http://127.0.0.1:4627...');
  await page.goto('http://127.0.0.1:4627', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);

  // Click on "🛡️ Runtimes" button
  console.log('Opening Runtimes Modal...');
  const runtimesButton = page.locator('button:has-text("Runtimes")');
  await runtimesButton.click();
  await page.waitForTimeout(800);

  // 1. Capture Profiles Tab
  console.log('Capturing runtimes-profiles.png...');
  await page.screenshot({ path: path.join(targetDir, 'runtimes-profiles.png'), fullPage: false });

  // 2. Click Register Runner
  console.log('Capturing runtimes-register.png...');
  await page.locator('button:has-text("+ Register Runner")').click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(targetDir, 'runtimes-register.png'), fullPage: false });

  // 3. Click Security Audit & Matrix
  console.log('Capturing runtimes-audit.png...');
  await page.locator('button:has-text("Security Audit & Matrix")').click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(targetDir, 'runtimes-audit.png'), fullPage: false });

  await browser.close();
  console.log('All screenshots captured successfully!');
}

capture().catch((err) => {
  console.error('Screenshot capture failed:', err);
  process.exit(1);
});
