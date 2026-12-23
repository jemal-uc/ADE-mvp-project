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
  await page.waitForTimeout(2000);

  // Click on Collaboration toolbar button
  console.log('Opening Collaboration Center modal...');
  const collabBtn = page.locator('button:has-text("Collaboration")');
  await collabBtn.waitFor({ state: 'visible', timeout: 10000 });
  await collabBtn.click();
  await page.waitForTimeout(1000);

  // 1. Messages Tab
  console.log('Capturing Messages Tab...');
  const msgPath = path.join(outputDir, 'collaboration-center-messages.png');
  await page.screenshot({ path: msgPath });
  fs.copyFileSync(msgPath, path.join(artifactDir, 'collaboration-center-messages.png'));

  // 2. Handoffs Tab
  console.log('Capturing Handoffs Tab...');
  await page.locator('button:has-text("Handoffs")').click();
  await page.waitForTimeout(1000);
  const handoffPath = path.join(outputDir, 'collaboration-center-handoffs.png');
  await page.screenshot({ path: handoffPath });
  fs.copyFileSync(handoffPath, path.join(artifactDir, 'collaboration-center-handoffs.png'));

  // 3. Shared Memory Tab
  console.log('Capturing Shared Memory Tab...');
  await page.locator('button:has-text("Shared Memory")').click();
  await page.waitForTimeout(1000);
  const memoryPath = path.join(outputDir, 'collaboration-center-memory.png');
  await page.screenshot({ path: memoryPath });
  fs.copyFileSync(memoryPath, path.join(artifactDir, 'collaboration-center-memory.png'));

  // 4. Peer Reviews Tab
  console.log('Capturing Peer Reviews Tab...');
  await page.locator('button:has-text("Peer Reviews")').click();
  await page.waitForTimeout(1000);
  const reviewPath = path.join(outputDir, 'collaboration-center-reviews.png');
  await page.screenshot({ path: reviewPath });
  fs.copyFileSync(reviewPath, path.join(artifactDir, 'collaboration-center-reviews.png'));

  // 5. Collaboration Graph Tab
  console.log('Capturing Collaboration Graph Tab...');
  await page.locator('button:has-text("Collaboration Graph")').click();
  await page.waitForTimeout(1000);
  const graphPath = path.join(outputDir, 'collaboration-center-graph.png');
  await page.screenshot({ path: graphPath });
  fs.copyFileSync(graphPath, path.join(artifactDir, 'collaboration-center-graph.png'));

  console.log('All screenshots captured successfully.');
  await browser.close();
}

capture().catch((err) => {
  console.error('Screenshot capture failed:', err);
  process.exit(1);
});
