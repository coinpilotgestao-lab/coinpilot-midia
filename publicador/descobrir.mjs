// Mostra os IDs da organização e do canal do Instagram no Buffer (não são segredos). Uso único, pelo GitHub Actions.
const r = await fetch('https://api.buffer.com', { method: 'POST', headers: { authorization: `Bearer ${process.env.BUFFER_TOKEN}`, 'content-type': 'application/json' },
  body: JSON.stringify({ query: 'query { account { organizations { id name channels { id name service isQueuePaused } } } }' }) });
const j = await r.json().catch(() => ({}));
if (!r.ok || j.errors) { console.error('Falhou:', j.errors?.[0]?.message || r.status); process.exit(1); }
for (const o of j.data.account.organizations) {
  console.log(`ORGANIZAÇÃO: ${o.name} -> BUFFER_ORG=${o.id}`);
  for (const c of o.channels || []) console.log(`  canal ${c.service} "${c.name}" -> BUFFER_CANAL=${c.id}${c.isQueuePaused ? ' (fila pausada)' : ''}`);
}
