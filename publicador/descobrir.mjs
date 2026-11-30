// Mostra os IDs da organização e do canal do Instagram no Buffer (não são segredos). Uso único, pelo GitHub Actions.
async function gql(query, variables = {}) {
  const r = await fetch('https://api.buffer.com', { method: 'POST', headers: { authorization: `Bearer ${process.env.BUFFER_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.errors) { console.error('Falhou:', r.status, JSON.stringify(j.errors || j).slice(0, 400)); return null; }
  return j.data;
}
if (!process.env.BUFFER_TOKEN) { console.error('BUFFER_TOKEN vazio'); process.exit(1); }
const a = await gql('query { account { id organizations { id name } } }');
if (!a) process.exit(1);
for (const o of a.account.organizations) {
  console.log(`ORGANIZAÇÃO: ${o.name} -> BUFFER_ORG=${o.id}`);
  const c = await gql('query($org:OrganizationId!){ channels(input:{organizationId:$org}) { id name service isQueuePaused } }', { org: o.id })
         || await gql('query($org:String!){ channels(input:{organizationId:$org}) { id name service } }', { org: o.id });
  for (const ch of c?.channels || []) console.log(`  canal ${ch.service} "${ch.name}" -> BUFFER_CANAL=${ch.id}${ch.isQueuePaused ? ' (fila pausada)' : ''}`);
}
