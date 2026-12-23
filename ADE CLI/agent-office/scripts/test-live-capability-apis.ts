async function testLiveApis() {
  console.log('Testing Live Phase 6B.1 Capability REST APIs on http://127.0.0.1:4627...');

  // 1. Stats
  const resStats = await fetch('http://127.0.0.1:4627/api/capabilities/stats');
  const stats = await resStats.json();
  console.log('1. Stats response:', stats.ok, 'Total:', stats.stats?.totalCapabilities);
  if (!stats.ok || stats.stats?.totalCapabilities < 20) throw new Error('Stats API failed');

  // 2. List all capabilities
  const resList = await fetch('http://127.0.0.1:4627/api/capabilities');
  const list = await resList.json();
  console.log('2. List capabilities response:', list.ok, 'Count:', list.capabilities?.length);
  if (!list.ok || list.capabilities?.length < 20) throw new Error('List capabilities failed');

  // 3. Athena capabilities
  const resAthena = await fetch('http://127.0.0.1:4627/api/agents/Athena/capabilities');
  const athena = await resAthena.json();
  console.log('3. Athena capabilities response:', athena.ok, 'Count:', athena.capabilities?.length);
  if (!athena.ok || athena.capabilities?.length !== 5) throw new Error('Athena capabilities failed');

  // 4. Create custom capability
  const resCreate = await fetch('http://127.0.0.1:4627/api/agents/Athena/capabilities', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      capabilityKey: 'variant_pathogenicity_scoring',
      capabilityName: 'Variant Pathogenicity Scoring',
      category: 'Genomics',
      description: 'Scoring genetic variant pathogenicity via deep learning priors.',
      declaredProficiency: 'advanced',
    }),
  });
  const created = await resCreate.json();
  console.log('4. Create capability response:', created.ok, 'Id:', created.capability?.capabilityId);
  if (!created.ok || !created.capability?.capabilityId) throw new Error('Create capability failed');

  const capId = created.capability.capabilityId;

  // 5. Update capability
  const resPatch = await fetch(`http://127.0.0.1:4627/api/capabilities/${encodeURIComponent(capId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      description: 'Updated description for live API verification test.',
      declaredProficiency: 'expert',
    }),
  });
  const patched = await resPatch.json();
  console.log('5. Patch capability response:', patched.ok, 'Proficiency:', patched.capability?.declaredProficiency);
  if (!patched.ok || patched.capability?.declaredProficiency !== 'expert') throw new Error('Patch capability failed');

  // 6. Record execution evidence
  const resEvidence = await fetch('http://127.0.0.1:4627/api/capabilities/evidence', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      agentId: 'Athena',
      capabilityKeyOrId: capId,
      outcome: 'success',
      reviewResult: 'approved',
      evidenceSource: 'operator_attestation',
    }),
  });
  const evidence = await resEvidence.json();
  console.log('6. Evidence response:', evidence.ok, 'State:', evidence.capability?.verificationState);
  if (!evidence.ok || evidence.capability?.verificationState !== 'observed') throw new Error('Evidence recording failed');

  // 7. Get History
  const resHistory = await fetch(`http://127.0.0.1:4627/api/capabilities/${encodeURIComponent(capId)}/history`);
  const history = await resHistory.json();
  console.log('7. History response:', history.ok, 'History count:', history.history?.length);
  if (!history.ok || history.history?.length !== 1) throw new Error('History failed');

  // 8. Delete capability
  const resDelete = await fetch(`http://127.0.0.1:4627/api/capabilities/${encodeURIComponent(capId)}`, {
    method: 'DELETE',
  });
  const deleted = await resDelete.json();
  console.log('8. Delete capability response:', deleted.ok);
  if (!deleted.ok) throw new Error('Delete failed');

  console.log('ALL LIVE CAPABILITY REST APIS VERIFIED AND WORKING!');
}

testLiveApis().catch((err) => {
  console.error('LIVE API TEST FAILED:', err);
  process.exit(1);
});
