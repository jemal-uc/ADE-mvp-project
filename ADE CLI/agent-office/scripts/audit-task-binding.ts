import * as path from 'path';
import * as os from 'os';
import { AppDatabase } from '../server/src/db/database.js';
import { RuntimeProfileRepository, TaskRepository } from '../server/src/db/repositories.js';
import { TaskDispatcher } from '../server/src/taskDispatcher.js';
import { type ADEAgentIdentity } from '../shared/identity.js';
import { type ADETask } from '../shared/task.js';

async function main() {
  const dbPath = path.join(os.homedir(), '.agent-office', 'ade-headquarters.db');
  const db = new AppDatabase({ dbPath });
  const runtimeRepo = new RuntimeProfileRepository(db);
  const taskRepo = new TaskRepository(db);

  const taskId = 'task-mwujc654-si5v';
  const allTasks = taskRepo.listTasks();
  const persistedTask = allTasks.find((t) => t.taskId === taskId);

  console.log('=== 1. PERSISTED SQLITE TASK ROW ===');
  console.log(JSON.stringify(persistedTask, null, 2));

  const dispatcher = new TaskDispatcher({
    taskManager: {
      getTask: (id: string) => (id === taskId ? persistedTask : undefined),
      updateTask: () => {},
    } as any,
    identityRegistry: {} as any,
    collaborationManager: {} as any,
    runtimeRepo,
  });

  const athenaIdentity: ADEAgentIdentity = {
    agentId: 1,
    instanceId: 'Athena',
    agentName: 'Athena',
    role: 'Research & Intelligence Specialist',
    department: 'Research & Analysis',
    status: 'idle',
    processId: 0,
    startTime: new Date().toISOString(),
    lastSeenTime: new Date().toISOString(),
    runtimeProfileId: undefined, // Bound dynamically via associatedAgentIds
  };

  console.log('\n=== 2. RUNTIME PROFILES REGISTERED ===');
  const profiles = runtimeRepo.listProfiles();
  console.log(JSON.stringify(profiles, null, 2));

  console.log('\n=== 3. DISPATCHER RESOLUTION AUDIT ===');

  // Scenario A: As-Is Persisted Task (requiredRuntimeProfileId = null, department = 'Research & Analysis')
  const resScenarioA = dispatcher.resolveProfileBinding(athenaIdentity, persistedTask!);
  console.log('\n--- Scenario A: Current Persisted Task (requiredRuntimeProfileId = null, dept = Research) ---');
  console.log(JSON.stringify(resScenarioA, null, 2));

  // Scenario B: Explicitly Set requiredRuntimeProfileId = 'profile-research-isolated'
  const taskExplicitResearch: ADETask = {
    ...persistedTask!,
    requiredRuntimeProfileId: 'profile-research-isolated',
  };
  const resScenarioB = dispatcher.resolveProfileBinding(athenaIdentity, taskExplicitResearch);
  console.log('\n--- Scenario B: Explicit requiredRuntimeProfileId = "profile-research-isolated" ---');
  console.log(JSON.stringify(resScenarioB, null, 2));

  // Scenario C: Explicitly Set requiredRuntimeProfileId = 'profile-host-default'
  const taskExplicitHost: ADETask = {
    ...persistedTask!,
    requiredRuntimeProfileId: 'profile-host-default',
  };
  const resScenarioC = dispatcher.resolveProfileBinding(athenaIdentity, taskExplicitHost);
  console.log('\n--- Scenario C: Explicit requiredRuntimeProfileId = "profile-host-default" ---');
  console.log(JSON.stringify(resScenarioC, null, 2));

  // Scenario D: Explicit requiredRuntimeProfileId for an unassociated agent (e.g. Apollo on research-isolated)
  const apolloIdentity: ADEAgentIdentity = {
    agentId: 2,
    instanceId: 'Apollo',
    agentName: 'Apollo',
    role: 'Security & Quality Lead',
    department: 'Quality Assurance',
    status: 'idle',
    processId: 0,
    startTime: new Date().toISOString(),
    lastSeenTime: new Date().toISOString(),
  };
  const resScenarioD = dispatcher.resolveProfileBinding(apolloIdentity, taskExplicitResearch);
  console.log('\n--- Scenario D: Apollo (Host-Only) tasked with profile-research-isolated ---');
  console.log(JSON.stringify(resScenarioD, null, 2));
}

main().catch(console.error);
