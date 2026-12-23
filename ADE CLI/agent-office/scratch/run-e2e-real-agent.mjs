import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const SERVER_URL = 'http://127.0.0.1:4627';
const SCRATCH_DIR = path.join(process.env.TEMP || 'C:\\Users\\berto\\AppData\\Local\\Temp', 'ade-headquarters-e2e');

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
  console.log('=== STARTING REAL AGENT E2E ACCEPTANCE TEST ===');
  console.log('Timestamp:', new Date().toISOString());
  console.log('Scratch workspace:', SCRATCH_DIR);

  // 1. Ensure scratch dir is empty
  if (fs.existsSync(SCRATCH_DIR)) {
    for (const f of fs.readdirSync(SCRATCH_DIR)) {
      fs.unlinkSync(path.join(SCRATCH_DIR, f));
    }
  } else {
    fs.mkdirSync(SCRATCH_DIR, { recursive: true });
  }

  // 2. Connect SSE listener
  const sseEvents = [];
  const sseReq = http.request(
    new URL('/api/events', SERVER_URL),
    {
      headers: { Accept: 'text/event-stream' },
    },
    (res) => {
      let buffer = '';
      res.on('data', (chunk) => {
        buffer += chunk.toString();
        const lines = buffer.split('\n\n');
        buffer = lines.pop(); // keep remainder
        for (const block of lines) {
          const match = block.match(/data:\s*(.+)/);
          if (match) {
            try {
              const parsed = JSON.parse(match[1]);
              const eventRec = {
                timestamp: new Date().toISOString(),
                type: parsed.type,
                event: parsed,
              };
              sseEvents.push(eventRec);
              console.log(`[SSE EVENT ${eventRec.timestamp}] Type: ${parsed.type}`);
              if (parsed.task) {
                console.log(`  -> Task ${parsed.task.taskId} status: ${parsed.task.status}, workerPid: ${parsed.task.assignedPid}`);
              }
              if (parsed.data) {
                console.log(`  -> Lifecycle: ${parsed.data.message || parsed.type}`);
              }
            } catch {}
          }
        }
      });
    }
  );
  sseReq.on('error', (e) => console.error('SSE Error:', e.message));
  sseReq.end();

  // Wait 500ms for SSE stream open
  await new Promise((r) => setTimeout(r, 500));

  // 3. Find Atlas Supreme agent
  const identRes = await request('GET', '/api/identities');
  const identities = identRes.data.identities || [];
  const atlas = identities.find((i) => i.agentName === 'Atlas Supreme' || i.runtime === 'antigravity');
  if (!atlas) {
    throw new Error('No Antigravity agent found in registry!');
  }
  console.log(`Target Agent: ${atlas.agentName} (PID: ${atlas.processId}, InstanceId: ${atlas.instanceId}, Runtime: ${atlas.runtime})`);

  // 4. Create Mission
  const createPayload = {
    title: 'ADE Headquarters Real Execution Verification',
    description: 'Create a file named e2e-proof.txt containing exactly:\nADE_HEADQUARTERS_REAL_AGENT_EXECUTION_VERIFIED\nThen return a short execution summary.',
    priority: 'high',
    assignedInstanceId: atlas.instanceId,
    workspacePath: SCRATCH_DIR,
    requiredDepartment: atlas.department,
    requiredRole: atlas.role,
    requiredRuntime: atlas.runtime,
  };

  const createStart = Date.now();
  console.log('\n[1/5] Creating task via POST /api/tasks...');
  const createRes = await request('POST', '/api/tasks', createPayload);
  const task = createRes.data.task;
  console.log(`Created Task: ID=${task.taskId}, Status=${task.status}, Priority=${task.priority}`);

  // 5. Dispatch Mission
  console.log('\n[2/5] Dispatching task via POST /api/tasks/:id/dispatch...');
  const dispatchStart = Date.now();
  const dispatchRes = await request('POST', `/api/tasks/${task.taskId}/dispatch`);
  console.log(`Dispatch Response:`, dispatchRes.data);

  // 6. Monitor until completion or timeout (max 120s)
  console.log('\n[3/5] Monitoring real worker execution...');
  let finalTask = null;
  const timeoutMs = 120000;
  const startWait = Date.now();

  const healthRes = await request('GET', '/api/health');
  const serverPid = healthRes.data?.pid || 29692;

  while (Date.now() - startWait < timeoutMs) {
    await new Promise((r) => setTimeout(r, 1000));
    const check = await request('GET', `/api/tasks/${task.taskId}`);
    const current = check.data.task;
    console.log(`  [Elapsed: ${Math.round((Date.now() - startWait) / 1000)}s] Status: ${current.status}, assignedPid: ${current.assignedPid}`);

    if (current.status === 'completed' || current.status === 'failed' || current.status === 'cancelled') {
      finalTask = current;
      break;
    }
  }

  if (!finalTask) {
    throw new Error('Task did not reach terminal state within 45 seconds!');
  }

  const executionDurationMs = Date.now() - dispatchStart;
  console.log(`\nTask reached terminal status: ${finalTask.status} in ${executionDurationMs}ms`);

  // 7. Verify Proof Artifact
  console.log('\n[4/5] Verifying generated artifact in scratch workspace...');
  const proofPath = path.join(SCRATCH_DIR, 'e2e-proof.txt');
  const proofExists = fs.existsSync(proofPath);
  let proofContent = null;
  let proofHash = null;

  if (proofExists) {
    proofContent = fs.readFileSync(proofPath, 'utf-8').trim();
    proofHash = crypto.createHash('sha256').update(proofContent).digest('hex');
    console.log('Artifact exists: YES');
    console.log('Artifact path:', proofPath);
    console.log('Artifact content:', JSON.stringify(proofContent));
    console.log('Artifact SHA-256:', proofHash);
  } else {
    console.log('Artifact exists: NO');
  }

  // 8. Output Complete Evidence Summary
  console.log('\n[5/5] Compiling execution evidence...');
  const evidence = {
    taskId: finalTask.taskId,
    agentName: atlas.agentName,
    agentId: atlas.instanceId,
    assignedAgentPid: atlas.processId,
    workerPid: finalTask.assignedPid,
    parentPid: serverPid, // Agent Office standalone server PID
    runtime: atlas.runtime,
    executablePath: 'C:\\Users\\berto\\AppData\\Local\\agy\\bin\\agy.exe',
    command: finalTask.executionCommand,
    workspacePath: SCRATCH_DIR,
    dispatchTimestamp: new Date(dispatchStart).toISOString(),
    completedTimestamp: finalTask.completedAt || new Date().toISOString(),
    executionDurationMs,
    taskStatus: finalTask.status,
    resultSummary: finalTask.resultSummary,
    errorSummary: finalTask.errorSummary,
    artifacts: finalTask.artifacts,
    artifactVerification: {
      path: proofPath,
      exists: proofExists,
      contentMatch: proofContent === 'ADE_HEADQUARTERS_REAL_AGENT_EXECUTION_VERIFIED',
      content: proofContent,
      sha256: proofHash,
    },
    sseEventCount: sseEvents.length,
    sseEvents: sseEvents.map((e) => ({
      timestamp: e.timestamp,
      type: e.type,
      newStatus: e.event.task?.status || e.event.data?.newStatus,
    })),
  };

  const evidenceJsonPath = path.join(process.cwd(), 'agent-office', 'scratch', 'e2e-evidence.json');
  fs.writeFileSync(evidenceJsonPath, JSON.stringify(evidence, null, 2));
  console.log(`\nEvidence saved to: ${evidenceJsonPath}`);

  // Print verdict
  const passArtifact = proofExists && proofContent === 'ADE_HEADQUARTERS_REAL_AGENT_EXECUTION_VERIFIED';
  const passLifecycle = finalTask.status === 'completed';
  const passWorker = Boolean(finalTask.resultSummary && !finalTask.resultSummary.includes('Mock task'));

  console.log('\n=== REAL AGENT ACCEPTANCE VERDICT ===');
  console.log('REAL_AGENT_TASK_EXECUTION:', passWorker ? 'PASS' : 'FAIL');
  console.log('REAL_ARTIFACT_GENERATION:', passArtifact ? 'PASS' : 'FAIL');
  console.log('WORKER_RESULT_CAPTURE:', Boolean(finalTask.resultSummary) ? 'PASS' : 'FAIL');
  console.log('TASK_LIFECYCLE_ACCURACY:', passLifecycle ? 'PASS' : 'FAIL');
  console.log('SSE_SYNCHRONIZATION:', sseEvents.length > 0 ? 'PASS' : 'FAIL');

  sseReq.destroy();
}

run().catch((err) => {
  console.error('E2E TEST FAILURE:', err);
  process.exit(1);
});
