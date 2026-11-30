// Diagnóstico da API do Buffer (só leitura): tipos usados pelo agendador e estado do canal. Não cria nada.
const T = process.env.BUFFER_TOKEN, ORG = process.env.BUFFER_ORG, CANAL = process.env.BUFFER_CANAL;
async function gql(query, variables = {}) {
  const r = await fetch('https://api.buffer.com', { method: 'POST', headers: { authorization: `Bearer ${T}`, 'content-type': 'application/json' }, body: JSON.stringify({ query, variables }) });
  return r.json().catch(() => ({}));
}
const fmt = (x) => x ? (x.name || (x.kind + '<' + fmt(x.ofType) + '>')) : '';
const T_REF = 'type{kind name ofType{kind name ofType{kind name ofType{name}}}}';
async function tipo(n) {
  const j = await gql(`query($n:String!){__type(name:$n){name kind inputFields{name ${T_REF}} enumValues{name} possibleTypes{name} fields{name type{kind name ofType{kind name}} args{name ${T_REF}}}}}`, { n });
  const t = j.data?.__type;
  if (!t) { console.log(n, '->', JSON.stringify(j.errors || j).slice(0, 200)); return; }
  console.log(`== ${n} (${t.kind})`);
  for (const f of t.inputFields || []) console.log('   ', f.name, fmt(f.type));
  for (const e of t.enumValues || []) console.log('    enum', e.name);
  for (const p of t.possibleTypes || []) console.log('    union', p.name);
  if (t.kind === 'OBJECT' && n !== 'Query' && n !== 'Mutation') for (const f of t.fields || []) console.log('   ', f.name, fmt(f.type));
  if (n === 'Query' || n === 'Mutation') for (const f of t.fields || []) if (/post|channel/i.test(f.name)) console.log('   ', f.name, '(', f.args.map((a) => a.name + ':' + fmt(a.type)).join(', '), ')');
}
for (const n of ['AssetInput', 'ImageMetadataInput', 'VideoMetadataInput', 'PostSortableKey', 'SortDirection', 'CreatePostPayload', 'Post', 'PostActionSuccess', 'MutationError', 'DeletePostInput']) await tipo(n);
const c = await gql('query($org:OrganizationId!){ channels(input:{organizationId:$org}) { id name service isQueuePaused } }', { org: ORG });
console.log('CANAIS', JSON.stringify(c.data || c.errors).slice(0, 400), 'esperado', CANAL);
