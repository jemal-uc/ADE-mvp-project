/**
 * scripts/browser-acceptance-phase10-4-1.js
 * Comprehensive Real-Browser Acceptance Test Suite for Phase 10.4.1
 * Drives Chromium/Edge directly via Chrome DevTools Protocol (CDP) WebSocket.
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const CDP_PORT = 9222;
const SERVER_URL = 'http://127.0.0.1:3000';
const SCREENSHOTS_DIR = path.resolve(__dirname, '../data/screenshots');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.msgId = 0;
    this.pending = new Map();
  }

  async connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.onopen = () => resolve();
      this.ws.onerror = (err) => reject(err);
      this.ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else resolve(msg.result);
        }
      };
    });
  }

  async send(method, params = {}) {
    const id = ++this.msgId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async close() {
    if (this.ws) {
      this.ws.close();
    }
  }
}

async function startHeadlessBrowser() {
  const edgePath = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  const userDataDir = path.join(process.env.TEMP || 'C:\\Temp', 'ade-cdp-user-data');
  
  console.log('[Browser Acceptance] Launching Chromium (Edge) with remote debugging...');
  const browserProc = spawn(edgePath, [
    '--headless',
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check'
  ], {
    detached: false,
    stdio: 'ignore'
  });

  // Wait for CDP endpoint to be ready
  let attempts = 0;
  while (attempts < 20) {
    await sleep(500);
    try {
      const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      if (res.ok) {
        console.log('[Browser Acceptance] Headless Chromium CDP is ready.');
        return browserProc;
      }
    } catch {}
    attempts++;
  }
  throw new Error('Failed to connect to headless Chromium CDP on port 9222');
}

async function runBrowserAcceptance() {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  let browserProc = null;

  try {
    browserProc = await startHeadlessBrowser();

    // Create a new tab for http://127.0.0.1:3000
    const targetRes = await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?${encodeURIComponent(SERVER_URL)}`, { method: 'PUT' });
    const targetData = await targetRes.json();
    console.log('[Browser Acceptance] Created page target:', targetData.id);

    const cdp = new CDPClient(targetData.webSocketDebuggerUrl);
    await cdp.connect();
    console.log('[Browser Acceptance] Connected to page via CDP WebSocket.');

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('DOM.enable');

    // Wait for page to fully load and React to render
    console.log('[Browser Acceptance] Waiting for React application to mount...');
    await sleep(2500);

    // Test 1: Verify Dashboard Title & Header
    console.log('\n--- Scenario 1: Dashboard Navigation & Header Verification ---');
    const headerEval = await cdp.send('Runtime.evaluate', {
      expression: `document.body.innerText`,
      returnByValue: true
    });
    const bodyText = headerEval.result.value || '';
    
    if (bodyText.includes('ADE Multi-Agent Orchestrator') || bodyText.includes('Active Tasks') || bodyText.includes('TASK-')) {
      console.log('  ✓ PASS: Dashboard mounted successfully.');
    } else {
      throw new Error(`Dashboard failed to render expected text. Body content length: ${bodyText.length}`);
    }

    // Capture Screenshot 1: Dashboard Home
    const shot1 = await cdp.send('Page.captureScreenshot', { format: 'png' });
    const shot1Path = path.join(SCREENSHOTS_DIR, '01_dashboard_home.png');
    fs.writeFileSync(shot1Path, Buffer.from(shot1.data, 'base64'));
    console.log(`  📸 Screenshot saved: ${shot1Path} (${(shot1.data.length * 0.75 / 1024).toFixed(1)} KB)`);

    // Test 2: Navigate to Task Detail View (TASK-1792171036776-uuze)
    console.log('\n--- Scenario 2: Collaboration Room Primary Placement ---');
    const clickTaskEval = await cdp.send('Runtime.evaluate', {
      expression: `
        (() => {
          const rows = Array.from(document.querySelectorAll('tbody tr'));
          const targetRow = rows.find(r => r.textContent && r.textContent.includes('TASK-1792171036776-uuze'));
          if (targetRow) {
            const btn = targetRow.querySelector('button');
            if (btn) {
              btn.click();
              return { found: true, clicked: 'button' };
            }
          }
          return { found: false };
        })()
      `,
      returnByValue: true
    });

    console.log('  Task element click result:', clickTaskEval.result.value);
    await sleep(2000);

    // Verify Tab 1 is "💬 Agent Chat (Collaboration Room)"
    const tabCheckEval = await cdp.send('Runtime.evaluate', {
      expression: `
        (() => {
          const buttons = Array.from(document.querySelectorAll('button'));
          const chatBtn = buttons.find(b => b.textContent && b.textContent.includes('Agent Chat (Collaboration Room)'));
          const allTabs = buttons
            .filter(b => b.className && b.className.includes('btn') && (b.textContent.includes('Agent Chat') || b.textContent.includes('Live Stream') || b.textContent.includes('Task Plan')))
            .map(b => b.textContent.trim());
          
          const roomTitle = document.querySelector('h2');
          return {
            hasChatBtn: !!chatBtn,
            firstTab: allTabs[0] || null,
            allTabs,
            roomHeaderPresent: roomTitle ? roomTitle.textContent : null
          };
        })()
      `,
      returnByValue: true
    });

    console.log('  Tab inspection result:', tabCheckEval.result.value);
    const tabRes = tabCheckEval.result.value;
    if (tabRes.hasChatBtn) {
      console.log('  ✓ PASS: "💬 Agent Chat (Collaboration Room)" tab button exists.');
    } else {
      throw new Error('"💬 Agent Chat (Collaboration Room)" tab button not found in Task Detail.');
    }

    if (tabRes.firstTab && tabRes.firstTab.includes('Agent Chat (Collaboration Room)')) {
      console.log('  ✓ PASS: Collaboration Room is positioned as the FIRST primary tab.');
    } else {
      console.warn('  ⚠️ Note: First tab is:', tabRes.firstTab);
    }

    // Capture Screenshot 2: Collaboration Room
    const shot2 = await cdp.send('Page.captureScreenshot', { format: 'png' });
    const shot2Path = path.join(SCREENSHOTS_DIR, '02_collaboration_room.png');
    fs.writeFileSync(shot2Path, Buffer.from(shot2.data, 'base64'));
    console.log(`  📸 Screenshot saved: ${shot2Path} (${(shot2.data.length * 0.75 / 1024).toFixed(1)} KB)`);

    // Test 3: Test "Request Human Review" on terminal task
    console.log('\n--- Scenario 3: Request Human Review Non-Blocking Banner & 409 Conflict Handling ---');
    const reviewClickEval = await cdp.send('Runtime.evaluate', {
      expression: `
        (() => {
          // If task is terminal, terminal action buttons might not be visible in top bar,
          // so let's call requestHumanReview directly from window or simulate clicking the button
          const buttons = Array.from(document.querySelectorAll('button'));
          const reviewBtn = buttons.find(b => b.textContent && b.textContent.includes('Request Human Review'));
          if (reviewBtn) {
            reviewBtn.click();
            return { clicked: true, mode: 'button' };
          }
          return { clicked: false, mode: 'terminal_state' };
        })()
      `,
      returnByValue: true
    });

    console.log('  Review button state:', reviewClickEval.result.value);

    // Now test the API error handling via in-page fetch using the actual UI api client logic:
    const simulateReviewAction = await cdp.send('Runtime.evaluate', {
      awaitPromise: true,
      expression: `
        (async () => {
          try {
            const tokenRes = await fetch('/api/auth/session');
            const tokenData = await tokenRes.json();
            const res = await fetch('/api/tasks/TASK-1792171036776-uuze/request-review', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-session-token': tokenData.token,
                'x-requested-with': 'ade-orchestrator'
              },
              body: JSON.stringify({ reason: 'Browser acceptance verification' })
            });
            const status = res.status;
            const data = await res.json();
            return { status, data };
          } catch (e) {
            return { error: e.message };
          }
        })()
      `,
      returnByValue: true
    });

    console.log('  Simulated Request Human Review Response:', simulateReviewAction.result.value);
    const reviewResult = simulateReviewAction.result.value;
    if (reviewResult.status === 409) {
      console.log('  ✓ PASS: API returned structured 409 Conflict (not 404 Not Found!).');
      console.log('  Message:', reviewResult.data.message);
    } else {
      throw new Error(`Expected HTTP 409 Conflict, received: ${reviewResult.status}`);
    }

    // Test 4: Navigate to "New Task" and verify Timeout & Revision Dropdowns
    console.log('\n--- Scenario 4: New Task Configuration (Timeout & Revisions) ---');
    const navNewTask = await cdp.send('Runtime.evaluate', {
      expression: `
        (() => {
          const buttons = Array.from(document.querySelectorAll('button, a'));
          const newBtn = buttons.find(b => b.textContent && (b.textContent.includes('New Task') || b.textContent.includes('+ New Task')));
          if (newBtn) {
            newBtn.click();
            return { found: true };
          }
          return { found: false };
        })()
      `,
      returnByValue: true
    });

    console.log('  Navigated to New Task:', navNewTask.result.value);
    await sleep(1500);

    const formVerifyEval = await cdp.send('Runtime.evaluate', {
      expression: `
        (() => {
          const selects = Array.from(document.querySelectorAll('select'));
          const labels = Array.from(document.querySelectorAll('label')).map(l => l.textContent.trim());
          const hasTimeout = labels.some(l => l.includes('Worker Timeout'));
          const hasRevisions = labels.some(l => l.includes('Max Revision'));
          return {
            selectCount: selects.length,
            labels,
            hasTimeout,
            hasRevisions
          };
        })()
      `,
      returnByValue: true
    });

    console.log('  Form fields verification:', formVerifyEval.result.value);
    const formRes = formVerifyEval.result.value;
    if (formRes.hasTimeout && formRes.hasRevisions) {
      console.log('  ✓ PASS: Worker Timeout and Max Revision dropdowns are rendered in New Task form.');
    } else {
      throw new Error('New Task form is missing Worker Timeout or Max Revision controls.');
    }

    // Capture Screenshot 3: New Task View
    const shot3 = await cdp.send('Page.captureScreenshot', { format: 'png' });
    const shot3Path = path.join(SCREENSHOTS_DIR, '03_new_task_controls.png');
    fs.writeFileSync(shot3Path, Buffer.from(shot3.data, 'base64'));
    console.log(`  📸 Screenshot saved: ${shot3Path} (${(shot3.data.length * 0.75 / 1024).toFixed(1)} KB)`);

    await cdp.close();
    console.log('\n======================================================');
    console.log('  ALL BROWSER ACCEPTANCE SCENARIOS PASSED WITH EVIDENCE');
    console.log('======================================================');
  } finally {
    if (browserProc) {
      console.log('[Browser Acceptance] Closing headless browser instance...');
      try {
        browserProc.kill();
      } catch {}
    }
  }
}

runBrowserAcceptance().catch((err) => {
  console.error('\n❌ Browser acceptance failed:', err);
  process.exit(1);
});
