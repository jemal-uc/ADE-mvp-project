const { chromium } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

async function run() {
  const artifactsDir = path.resolve(__dirname, '../artifacts');
  fs.mkdirSync(artifactsDir, { recursive: true });
  const screenshotPath = path.join(artifactsDir, 'agent-office-visual-verification.png');

  console.log('[VerifyUI] Launching browser...');
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

  const consoleLogs = [];
  page.on('console', (msg) => {
    const text = `[${msg.type().toUpperCase()}] ${msg.text()}`;
    consoleLogs.push(text);
    console.log('[BrowserConsole]', text);
  });

  page.on('pageerror', (err) => {
    console.error('[PageError]', err.message);
  });

  console.log('[VerifyUI] Navigating to http://localhost:4627 ...');
  await page.goto('http://localhost:4627', { waitUntil: 'domcontentloaded' });

  console.log('[VerifyUI] Waiting for canvas and UI elements...');
  await page.waitForSelector('canvas', { timeout: 10000 });

  // Let animations and SSE event stream run for 3 seconds
  await page.waitForTimeout(3000);

  const canvasInfo = await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    const root = document.getElementById('root');
    const toolbar = document.querySelector('[role="toolbar"], nav, button');
    return {
      canvasExists: !!canvas,
      canvasWidth: canvas ? canvas.width : 0,
      canvasHeight: canvas ? canvas.height : 0,
      rootChildren: root ? root.children.length : 0,
      hasToolbar: !!toolbar,
      bodyText: document.body.innerText.slice(0, 300),
    };
  });

  console.log('[VerifyUI] Canvas Info:', JSON.stringify(canvasInfo, null, 2));

  console.log(`[VerifyUI] Saving screenshot to ${screenshotPath} ...`);
  await page.screenshot({ path: screenshotPath, fullPage: true });

  await browser.close();
  console.log('[VerifyUI] Visual verification complete. Screenshot saved successfully.');
}

run().catch((err) => {
  console.error('[VerifyUI Error]', err);
  process.exit(1);
});
