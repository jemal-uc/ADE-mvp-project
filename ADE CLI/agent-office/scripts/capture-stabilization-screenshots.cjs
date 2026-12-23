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
  await page.waitForTimeout(3000);

  // Click on Missions button
  console.log('Opening Missions Command Center modal...');
  const missionsBtn = page.locator('button:has-text("Missions")');
  await missionsBtn.waitFor({ state: 'visible', timeout: 10000 });
  await missionsBtn.click();
  await page.waitForTimeout(1500);

  const tcPath = path.join(outputDir, 'stabilization-missions-modal.png');
  await page.screenshot({ path: tcPath });
  fs.copyFileSync(tcPath, path.join(artifactDir, 'stabilization-missions-modal.png'));

  await browser.close();
  console.log('Missions modal screenshot captured successfully!');
}

capture().catch((err) => {
  console.error('Capture error:', err);
  process.exit(1);
});
