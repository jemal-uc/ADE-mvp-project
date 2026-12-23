import http from 'http';
import fs from 'fs';
import path from 'path';

const SERVER_URL = 'http://127.0.0.1:4627';

function request(method, urlPath, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlPath, SERVER_URL);
    const req = http.request(
      url,
      {
        method,
        headers: {
          'Content-Type': 'application/json',
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            const parsed = data ? JSON.parse(data) : {};
            resolve({ status: res.statusCode, data: parsed });
          } catch {
            resolve({ status: res.statusCode, raw: data });
          }
        });
      }
    );
    req.on('error', reject);
    if (body) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

async function run() {
  console.log('=== STARTING CONTROLLED FAILURE & RESILIENCE TESTS ===\n');
  const results = {};

  // Test 1: Duplicate Dispatch Prevention (on completed task)
  console.log('[Test 1] Duplicate Dispatch Prevention (Completed Task)...');
  const task1 = (await request('POST', '/api/tasks', {
    title: 'Duplicate Dispatch Test - Completed',
    status: 'draft',
  })).data.task;
  // Transition directly to completed via PUT
  await request('PUT', `/api/tasks/${task1.taskId}`, { status: 'queued' });
  await request('PUT', `/api/tasks/${task1.taskId}`, { status: 'running' });
  await request('PUT', `/api/tasks/${task1.taskId}`, { status: 'completed' });
  
  const dupResult1 = await request('POST', `/api/tasks/${task1.taskId}/dispatch`);
  console.log('  Dispatch on completed task response:', dupResult1.data);
  const pass1 = dupResult1.data.success === false && dupResult1.data.message.includes('terminal state');
  console.log('  Result:', pass1 ? 'PASS' : 'FAIL');
  results.duplicateDispatchCompleted = pass1;

  // Test 2: Duplicate Dispatch Prevention (on already running task)
  console.log('\n[Test 2] Duplicate Dispatch Prevention (Running Task)...');
  const task2 = (await request('POST', '/api/tasks', {
    title: 'Duplicate Dispatch Test - Running',
  })).data.task;
  await request('PUT', `/api/tasks/${task2.taskId}`, { status: 'running' });

  const dupResult2 = await request('POST', `/api/tasks/${task2.taskId}/dispatch`);
  console.log('  Dispatch on running task response:', dupResult2.data);
  const pass2 = dupResult2.data.success === false && dupResult2.data.message.includes('already running');
  console.log('  Result:', pass2 ? 'PASS' : 'FAIL');
  results.duplicateDispatchRunning = pass2;

  // Test 3: Controlled Worker Termination (Cancellation)
  console.log('\n[Test 3] Controlled Worker Termination (Cancellation)...');
  const task3 = (await request('POST', '/api/tasks', {
    title: 'Cancellation Test Task',
  })).data.task;
  await request('PUT', `/api/tasks/${task3.taskId}`, { status: 'running' });
  
  const cancelRes = await request('POST', `/api/tasks/${task3.taskId}/cancel`, {
    reason: 'Controlled test termination',
  });
  console.log('  Cancel response:', cancelRes.data);
  const afterCancel = (await request('GET', `/api/tasks/${task3.taskId}`)).data.task;
  console.log('  Task status after cancellation:', afterCancel.status);
  console.log('  Task errorSummary:', afterCancel.errorSummary);
  const pass3 = afterCancel.status === 'cancelled' && afterCancel.errorSummary === 'Controlled test termination';
  console.log('  Result:', pass3 ? 'PASS' : 'FAIL');
  results.workerTermination = pass3;

  // Test 4: Approval Gate Blocking
  console.log('\n[Test 4] Dispatch Prevention on Unapproved Task...');
  const task4 = (await request('POST', '/api/tasks', {
    title: 'Unapproved Task Dispatch',
    requiresApproval: true,
  })).data.task;
  console.log('  Task initial status:', task4.status);
  const unapprovedDispatch = await request('POST', `/api/tasks/${task4.taskId}/dispatch`);
  console.log('  Dispatch on unapproved task:', unapprovedDispatch.data);
  const pass4 = unapprovedDispatch.data.success === false && unapprovedDispatch.data.message.includes('awaiting approval');
  console.log('  Result:', pass4 ? 'PASS' : 'FAIL');
  results.unapprovedDispatchBlocked = pass4;

  // Test 5: Illegal State Transition Rejection
  console.log('\n[Test 5] Illegal State Transition Enforcement...');
  const task5 = (await request('POST', '/api/tasks', {
    title: 'State Transition Violation Test',
  })).data.task;
  // Try illegal transition directly from queued to completed (skipping running/assigned)
  const illegalUpdate = await request('PUT', `/api/tasks/${task5.taskId}`, {
    status: 'completed',
  });
  console.log('  Illegal update response:', illegalUpdate.data);
  const pass5 = illegalUpdate.status === 400 && illegalUpdate.data.ok === false;
  console.log('  Result:', pass5 ? 'PASS' : 'FAIL');
  results.illegalTransitionRejected = pass5;

  console.log('\n=== FAILURE & RESILIENCE TEST SUMMARY ===');
  console.log(JSON.stringify(results, null, 2));

  const allPassed = Object.values(results).every(Boolean);
  console.log('\nOVERALL FAILURE HANDLING VERDICT:', allPassed ? 'PASS' : 'FAIL');

  const evidencePath = path.join(process.cwd(), 'agent-office', 'scratch', 'failure-evidence.json');
  fs.writeFileSync(evidencePath, JSON.stringify(results, null, 2));
}

run().catch((e) => {
  console.error('Failure tests crashed:', e);
  process.exit(1);
});
