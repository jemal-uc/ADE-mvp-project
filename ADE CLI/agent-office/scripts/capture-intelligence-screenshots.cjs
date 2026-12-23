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

  // Click on Intelligence toolbar button
  console.log('Opening Historical Intelligence Center modal...');
  const intelBtn = page.locator('button:has-text("Intelligence")');
  await intelBtn.waitFor({ state: 'visible', timeout: 10000 });
  await intelBtn.click();
  await page.waitForTimeout(1500);

  // 1. Overview Tab
  console.log('Capturing Executive Overview Tab...');
  const ovPath = path.join(outputDir, 'intelligence-overview.png');
  await page.screenshot({ path: ovPath });
  fs.copyFileSync(ovPath, path.join(artifactDir, 'intelligence-overview.png'));

  // 2. Agent Performance Tab
  console.log('Capturing Agent Performance Tab...');
  await page.locator('button:has-text("Agent Performance")').click();
  await page.waitForTimeout(1000);
  const agentPath = path.join(outputDir, 'intelligence-agents.png');
  await page.screenshot({ path: agentPath });
  fs.copyFileSync(agentPath, path.join(artifactDir, 'intelligence-agents.png'));

  // 3. Departments Tab
  console.log('Capturing Departments Tab...');
  await page.locator('button:has-text("Departments")').click();
  await page.waitForTimeout(1000);
  const deptPath = path.join(outputDir, 'intelligence-departments.png');
  await page.screenshot({ path: deptPath });
  fs.copyFileSync(deptPath, path.join(artifactDir, 'intelligence-departments.png'));

  // 4. Task Lifecycle Tab
  console.log('Capturing Task Lifecycle Tab...');
  await page.locator('button:has-text("Task Lifecycle")').click();
  await page.waitForTimeout(1000);
  const taskPath = path.join(outputDir, 'intelligence-tasks.png');
  await page.screenshot({ path: taskPath });
  fs.copyFileSync(taskPath, path.join(artifactDir, 'intelligence-tasks.png'));

  // 5. Worker Executions Tab
  console.log('Capturing Worker Executions Tab...');
  await page.locator('button:has-text("Worker Executions")').click();
  await page.waitForTimeout(1000);
  const execPath = path.join(outputDir, 'intelligence-executions.png');
  await page.screenshot({ path: execPath });
  fs.copyFileSync(execPath, path.join(artifactDir, 'intelligence-executions.png'));

  // 6. Collaboration Tab
  console.log('Capturing Collaboration Tab...');
  await page.locator('button:has-text("Collaboration")').nth(1).click();
  await page.waitForTimeout(1000);
  const collabPath = path.join(outputDir, 'intelligence-collaboration.png');
  await page.screenshot({ path: collabPath });
  fs.copyFileSync(collabPath, path.join(artifactDir, 'intelligence-collaboration.png'));

  // 7. Database & Ops Tab
  console.log('Capturing Database & Ops Tab...');
  await page.locator('button:has-text("Database & Ops")').click();
  await page.waitForTimeout(1000);
  const dbPath = path.join(outputDir, 'intelligence-database.png');
  await page.screenshot({ path: dbPath });
  fs.copyFileSync(dbPath, path.join(artifactDir, 'intelligence-database.png'));

  console.log('All historical intelligence screenshots captured successfully.');
  await browser.close();
}

capture().catch((err) => {
  console.error('Screenshot capture failed:', err);
  process.exit(1);
});
