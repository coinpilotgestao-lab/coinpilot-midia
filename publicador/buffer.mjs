// Agendador da CoinPilot pelo Buffer (plano grátis, Instagram conectado direto, sem Facebook).
// Lê conteudo/fila.json e, para itens com APROVAÇÃO VÁLIDA do proprietário (aprovacao.mjs: hash do conteúdo) das próximas JANELA_H horas, cria o post agendado no Buffer
// (API GraphQL oficial, chave pessoal). Depois confere o que já passou do horário: publicado ou falhou.
// Proteções: validação de conteúdo (validar.mjs), sem duplicar (id gravado + conferência na fila do Buffer),
// fila do Buffer limitada (MAX_NA_FILA), registro de falhas em relatorios/alertas.json e saída com erro (o GitHub
// avisa por e-mail quando a execução falha). Sem BUFFER_TOKEN = modo teste (não chama o Buffer).
// Variáveis: BUFFER_TOKEN (segredo), BUFFER_ORG, BUFFER_CANAL, MIDIA_BASE (URL pública das mídias).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validarItem } from './validar.mjs';
import { aprovacaoValida, lerAprovacoes } from './aprovacao.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FILA = resolve(RAIZ, process.env.FILA || 'conteudo/fila.json');
const MIDIA_DIR = resolve(RAIZ, process.env.MIDIA_DIR || 'midia');
const MIDIA = (process.env.MIDIA_BASE || 'https://exemplo.invalid/midia').replace(/\/$/, '');
const { BUFFER_TOKEN, BUFFER_ORG, BUFFER_CANAL } = process.env;
const TESTE = !BUFFER_TOKEN || process.argv.includes('--teste');
const JANELA_H = Number(process.env.JANELA_H || 72);       // agenda só o que vence nas próximas 72 h
const MAX_NA_FILA = Number(process.env.MAX_NA_FILA || 8);   // folga abaixo do limite da fila grátis
const agora = Date.now();
const alertas = [];
const chave = (it) => createHash('sha256').update(`${it.id}|${it.data}|${it.legenda || ''}`).digest('hex').slice(0, 16);

async function gql(query, variables = {}) {
  if (TESTE) return null;
  for (let t = 0; t < 3; t++) {
    const r = await fetch('https://api.buffer.com', { method: 'POST', headers: { authorization: `Bearer ${BUFFER_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ query, variables }) });
    if (r.status === 429) { await new Promise((s) => setTimeout(s, Number(r.headers.get('retry-after') || 30) * 1000)); continue; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.errors) throw new Error(`Buffer: ${j.errors?.[0]?.message || r.status}`); // nunca inclui o token
    return j.data;
  }
  throw new Error('Buffer: limite de requisições');
}
const Q_AGENDADOS = `query($org:OrganizationId!,$canal:ChannelId!){posts(first:50,input:{organizationId:$org,filter:{status:[scheduled,sending],channelIds:[$canal]}}){edges{node{id text dueAt status}}}}`;
const Q_ENVIADOS = `query($org:OrganizationId!,$canal:ChannelId!){posts(first:50,input:{organizationId:$org,sort:[{field:dueAt,direction:desc}],filter:{status:[sent,error],channelIds:[$canal]}}){edges{node{id dueAt status externalLink}}}}`;
const M_APAGAR = `mutation($input:DeletePostInput!){deletePost(input:$input){__typename}}`;
const M_CRIAR = `mutation($input:CreatePostInput!){createPost(input:$input){__typename ... on PostActionSuccess{post{id dueAt status}} ... on MutationError{message}}}`;

function entrada(it) {
  const url = (a) => `${MIDIA}/${encodeURI(a)}`;
  const video = (a) => /\.mp4$/i.test(a);
  const assets = it.arquivos.map((a) => video(a) ? { video: { url: url(a), metadata: { thumbnailOffset: Math.round((it.capa_s ?? 3.2) * 1000) } } }
    : { image: { url: url(a), metadata: { altText: it.alt || it.tema || 'CoinPilot' } } });
  const tipo = it.tipo === 'reel' ? 'reel' : it.tipo === 'story' ? 'story' : 'post'; // carrossel = 'post' com várias imagens (o Buffer recusa 'carousel' no Instagram)
  return { text: it.tipo === 'story' ? '' : it.legenda, channelId: BUFFER_CANAL, schedulingType: 'automatic', mode: 'customScheduled', needsApproval: false,
    dueAt: new Date(it.data).toISOString(), assets, metadata: { instagram: { type: tipo, shouldShareToFeed: tipo !== 'story' } } };
}

const fila = JSON.parse(readFileSync(FILA, 'utf8'));
// 1) o que já está agendado no Buffer (dedup e limite da fila)
let idsNoBufferInicial;
const agendados = TESTE ? [] : (await gql(Q_AGENDADOS, { org: BUFFER_ORG, canal: BUFFER_CANAL })).posts.edges.map((e) => e.node);
idsNoBufferInicial = new Set(agendados.map((p) => p.id));
const iso = (d) => new Date(d).toISOString();
const jaNoBuffer = new Set(agendados.filter((p) => idsNoBufferInicial.has(p.id)).map((p) => `${iso(p.dueAt)}|${(p.text || '').slice(0, 60)}`));
const aprovacoes = lerAprovacoes(resolve(RAIZ, 'conteudo/aprovacoes.json'));
const avisos = [];
// 1b) TRAVA DE APROVAÇÃO: post nosso no Buffer sem aprovação válida do proprietário (ou alterado depois dela) sai do Buffer.
let removidos = 0;
const idsNoBuffer = new Set(agendados.map((p) => p.id));
for (const it of fila.itens) {
  if (!it.buffer_id || it.estado === 'publicado' || aprovacaoValida(it, aprovacoes, MIDIA_DIR)) continue;
  if (TESTE) { console.log('[teste] tiraria do Buffer', it.id); continue; }
  if (it.buffer_id !== 'ja-agendado' && idsNoBuffer.has(it.buffer_id)) {
    try {
      const r = (await gql(M_APAGAR, { input: { id: it.buffer_id } })).deletePost;
      if (!r || /Failure|Error/.test(r.__typename)) throw new Error(r?.__typename || 'sem resposta');
      idsNoBuffer.delete(it.buffer_id); removidos++;
    } catch (e) { alertas.push(`${it.id}: sem aprovação e não saiu do Buffer (${String(e.message).slice(0, 120)}); pausar no Buffer`); continue; }
  }
  delete it.buffer_id; delete it.chave; delete it.agendado_em;
  it.estado = it.nota_ajuste ? 'ajustes_solicitados' : 'aguardando_aprovacao';
}
const nossos = new Set(fila.itens.map((i) => i.buffer_id).filter(Boolean));
for (const p of agendados) if (idsNoBuffer.has(p.id) && !nossos.has(p.id)) avisos.push(`post ${p.id} (${p.dueAt}) está no Buffer fora da fila (agendado à mão?)`);
let naFila = idsNoBuffer.size, criados = 0;
for (const it of fila.itens.sort((a, b) => Date.parse(a.data) - Date.parse(b.data))) {
  if (it.estado !== 'aprovado' || it.buffer_id) continue;
  if (!aprovacaoValida(it, aprovacoes, MIDIA_DIR)) { it.estado = 'aguardando_aprovacao'; continue; } // "aprovado" sem registro válido não passa
  const quando = Date.parse(it.data);
  if (quando < agora + 10 * 60000 || quando > agora + JANELA_H * 3600000) continue;
  if (naFila >= MAX_NA_FILA) break;
  const erros = validarItem(it, MIDIA_DIR);
  if (erros.length) { it.estado = 'bloqueado'; it.erro = erros.join('; '); alertas.push(`${it.id}: bloqueado (${it.erro})`); continue; }
  const inp = entrada(it);
  if (jaNoBuffer.has(`${inp.dueAt}|${(inp.text || '').slice(0, 60)}`)) { it.buffer_id = 'ja-agendado'; it.estado = 'agendado'; continue; }
  if (TESTE) { console.log(`[teste] agendaria ${it.id} (${it.tipo}) para ${inp.dueAt} com ${inp.assets.length} mídia(s)`); criados++; continue; }
  try {
    const r = (await gql(M_CRIAR, { input: inp })).createPost;
    if (r.message) throw new Error(r.message);
    Object.assign(it, { estado: 'agendado', buffer_id: r.post.id, chave: chave(it), agendado_em: new Date().toISOString() });
    naFila++; criados++;
  } catch (e) { it.tentativas = (it.tentativas || 0) + 1; it.erro = String(e.message).slice(0, 200); alertas.push(`${it.id}: falha ao agendar (${it.erro})`); if (it.tentativas >= 3) it.estado = 'erro'; }
}
// 2) conferência: o que passou do horário foi publicado?
if (!TESTE) {
  const fim = (await gql(Q_ENVIADOS, { org: BUFFER_ORG, canal: BUFFER_CANAL })).posts.edges.map((e) => e.node);
  const enviados = new Map(fim.filter((p) => p.status === 'sent').map((p) => [p.id, p]));
  const comErro = new Set(fim.filter((p) => p.status === 'error').map((p) => p.id));
  const aindaAgendados = idsNoBuffer;
  for (const it of fila.itens) {
    if (it.estado !== 'agendado' || !it.buffer_id || it.buffer_id === 'ja-agendado') continue;
    if (enviados.has(it.buffer_id)) { it.estado = 'publicado'; it.publicado_em = new Date().toISOString(); it.link = enviados.get(it.buffer_id).externalLink || undefined; continue; }
    if (comErro.has(it.buffer_id)) { it.estado = 'erro'; it.erro = 'o Buffer não conseguiu publicar'; alertas.push(it.id + ': falha na publicação (confira o Buffer)'); continue; }
    if (Date.parse(it.data) < agora - 2 * 3600000 && !aindaAgendados.has(it.buffer_id)) { it.estado = 'erro'; it.erro = 'não publicado 2 h após o horário'; alertas.push(`${it.id}: não foi publicado (confira o Buffer)`); }
  }
}
if (!TESTE || process.argv.includes('--gravar')) writeFileSync(FILA, JSON.stringify(fila, null, 1));
mkdirSync(resolve(RAIZ, 'relatorios'), { recursive: true });
writeFileSync(resolve(RAIZ, 'relatorios', 'ultima_execucao.json'), JSON.stringify({ quando: new Date().toISOString(), teste: TESTE, criados, removidos_sem_aprovacao: removidos, naFila, alertas, avisos }, null, 1));
console.log(`${TESTE ? 'MODO TESTE: ' : ''}${removidos} removido(s) sem aprovação; ${criados} agendado(s); ${naFila} na fila do Buffer; ${alertas.length} alerta(s).`);
for (const a of alertas) console.error('ALERTA', a);
for (const a of avisos) console.log('AVISO', a);
if (alertas.length) process.exitCode = 1; // a execução aparece como falha e o GitHub avisa por e-mail
