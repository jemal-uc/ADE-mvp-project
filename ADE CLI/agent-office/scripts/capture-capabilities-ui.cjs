const { chromium } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

async function capture() {
  const outputDir = path.resolve(__dirname, '../screenshots');
  const artifactDir = 'C:/Users/berto/.gemini/antigravity/brain/0aba1ba6-d7ac-4342-ad3b-a7d822e97e5c/screenshots';

  fs.mkdirSync(outputDir, { recursive: true });
  fs.mkdirSync(artifactDir, { recursive: true });

  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  console.log('Navigating to http://127.0.0.1:4627...');
  await page.goto('http://127.0.0.1:4627', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(3000);

  // 1. Capture overall office view
  const overviewPath = path.join(outputDir, 'phase6b1-office-overview.png');
  await page.screenshot({ path: overviewPath });
  fs.copyFileSync(overviewPath, path.join(artifactDir, 'phase6b1-office-overview.png'));
  console.log('Captured office overview.');

  // 2. Open Agent Detail Drawer by clicking Athena or Atlas Supreme
  console.log('Looking for agent card in roster...');
  // The roster lists agents; let's click on an agent row or text
  const agentCard = page.locator('text=Athena').first();
  if (await agentCard.isVisible()) {
    console.log('Clicking Athena...');
    await agentCard.click();
    await page.waitForTimeout(2000);
  } else {
    const atlasCard = page.locator('text=Atlas Supreme').first();
    if (await atlasCard.isVisible()) {
      console.log('Clicking Atlas Supreme...');
      await atlasCard.click();
      await page.waitForTimeout(2000);
    }
  }

  // 3. Capture Agent Detail Drawer with capabilities
  const drawerPath = path.join(outputDir, 'phase6b1-capabilities-drawer.png');
  await page.screenshot({ path: drawerPath });
  fs.copyFileSync(drawerPath, path.join(artifactDir, 'phase6b1-capabilities-drawer.png'));
  console.log('Captured Agent Detail Drawer with Capabilities & Skills.');

  await browser.close();
  console.log('Screenshot capture completed successfully!');
}

capture().catch((err) => {
  console.error('Capture error:', err);
  process.exit(1);
});
