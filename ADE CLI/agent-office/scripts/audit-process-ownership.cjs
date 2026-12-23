const http = require('node:http');
const { execSync } = require('node:child_process');

http.get('http://127.0.0.1:4627/api/agents', (res) => {
  let data = '';
  res.on('data', chunk => data += chunk);
  res.on('end', () => {
    const json = JSON.parse(data);
    console.log('=== AGENTS AND ACTIVE INSTANCES ===');
    for (const a of json.agents) {
      console.log(`Agent: ${a.agentName} (${a.role}, ${a.department})`);
      console.log(`  Presence: ${a.presence}, Active Instances: ${a.activeInstanceCount}`);
      if (a.activeInstances && a.activeInstances.length > 0) {
        console.log('  Active Instances:', a.activeInstances);
        for (const inst of a.activeInstances) {
          try {
            const procInfo = execSync(`powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"ProcessId = ${inst.pid}\\" | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress"`).toString().trim();
            console.log(`  OS Process Info (PID ${inst.pid}):`, procInfo);
          } catch (e) {
            console.log(`  Could not query OS process for PID ${inst.pid}`);
          }
        }
      }
    }
  });
});
