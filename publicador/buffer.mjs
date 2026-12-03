// Agendador da CoinPilot pelo Buffer (plano grátis, Instagram conectado direto, sem Facebook).
// Lê conteudo/fila.json e, para itens com APROVAÇÃO VÁLIDA do proprietário (aprovacao.mjs: hash do conteúdo) das próximas JANELA_H horas, cria o post agendado no Buffer
// (API GraphQL oficial, chave pessoal). Depois confere o que já passou do horário: publicado ou falhou.
// Proteções: validação de conteúdo (validar.mjs), sem duplicar (id gravado + conferência na fila do Buffer),
// fila do Buffer limitada (MAX_NA_FILA), registro de falhas em relatorios/alertas.json; quem decide a falha da execução (e-mail do GitHub)
// é o rodar.mjs (02/12/2026), que separa falha técnica de falta de conteúdo e não repete o mesmo aviso. Sem BUFFER_TOKEN = modo teste (não chama o Buffer).
// Variáveis: BUFFER_TOKEN (segredo), BUFFER_ORG, BUFFER_CANAL, MIDIA_BASE (URL pública das mídias).
// TikTok (preparado em 01/12/2026, DESLIGADO por padrão): só liga com a variável BUFFER_CANAL_TIKTOK (id do canal do
// TikTok no Buffer). Sem ela nada muda. Ligado: os mesmos Reels APROVADOS (mesmo vídeo e mesma aprovação/hash) vão também
// para o TikTok, TIKTOK_ATRASO_MIN minutos depois do horário do Instagram (padrão 45) e com a legenda adaptada
// (it.legenda_tiktok, se houver; senão a do Instagram sem linhas que citem o Instagram e com no máx. 5 hashtags).
// Estado separado em it.tiktok {estado, data, buffer_id, link}; nunca mexe no estado do Instagram.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validarItem } from './validar.mjs';
import { aprovacaoValida, hashItem, lerAprovacoes } from './aprovacao.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FILA = resolve(RAIZ, process.env.FILA || 'conteudo/fila.json');
const MIDIA_DIR = resolve(RAIZ, process.env.MIDIA_DIR || 'midia');
const MIDIA = (process.env.MIDIA_BASE || 'https://exemplo.invalid/midia').replace(/\/$/, '');
const { BUFFER_TOKEN, BUFFER_ORG, BUFFER_CANAL } = process.env;
const TESTE = !BUFFER_TOKEN || process.argv.includes('--teste');
const CANAL_TT = process.env.BUFFER_CANAL_TIKTOK || '';           // vazio = TikTok desligado (padrão)
const ATRASO_TT = Number(process.env.TIKTOK_ATRASO_MIN ?? 45) * 60000;
// 03/12/2026 (Donelli): no TikTok só conteúdo NOVO. Nada que já saiu no Instagram antes da ligação vai para lá:
// o item precisa ter aprovação registrada a partir de TIKTOK_DESDE e nenhum arquivo dele pode ter sido publicado antes.
// 03/12/2026 05:40Z: corte = antes da 1ª aprovação dos conteúdos novos (lote 4); nada aprovado antes entra no TikTok
const TT_DESDE = Date.parse(process.env.TIKTOK_DESDE || '2026-12-03T05:40:00Z');
const JANELA_H = Number(process.env.JANELA_H || 72);       // agenda só o que vence nas próximas 72 h
const MAX_NA_FILA = Number(process.env.MAX_NA_FILA || 8);   // folga abaixo do limite da fila grátis
const agora = Date.now();
const alertas = [];
const chave = (it) => createHash('sha256').update(`${it.id}|${it.data}|${it.legenda || ''}`).digest('hex').slice(0, 16);

// 03/12/2026: o push de mídia nova dispara este agendador ANTES do GitHub Pages publicar o arquivo; o Buffer respondia
// "Video could not be read from its URL" e virava erro técnico (e-mail). Agora: mídia ainda fora do ar = espera a próxima rodada.
// Conteúdo refeito usa o mesmo nome de arquivo: o tamanho no ar tem de ser o do arquivo novo (senão o Buffer pega o velho).
async function midiaNoAr(arquivos) {
  for (const a of arquivos || []) {
    try {
      const r = await fetch(`${MIDIA}/${encodeURI(a)}`, { method: 'HEAD' }); if (!r.ok) return false;
      const n = Number(r.headers.get('content-length')), local = resolve(MIDIA_DIR, a);
      if (n && existsSync(local) && statSync(local).size !== n) return false;
    } catch { return false; }
  }
  return true;
}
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
const Q_ENVIADOS = `query($org:OrganizationId!,$canal:ChannelId!){posts(first:50,input:{organizationId:$org,sort:[{field:dueAt,direction:desc}],filter:{status:[sent,error],channelIds:[$canal]}}){edges{node{id text dueAt status externalLink}}}}`;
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

// TikTok: legenda adaptada e entrada do post (sem metadados do Instagram; vídeo vertical já é o formato do TikTok)
function legendaTikTok(it) {
  if (it.legenda_tiktok) return it.legenda_tiktok;
  let n = 0;
  const linhas = String(it.legenda || '').split('\n').filter((l) => !/instagram|link na bio|\bstories?\b/i.test(l))
    .map((l) => l.replace(/#\w+/g, (h) => (++n <= 5 ? h : '')).replace(/\s{2,}/g, ' ').trimEnd());
  return linhas.join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 2200);
}
// reagendamento do TikTok: a marca (e o horário novo) sobrevive aos re-agendamentos, para nunca passar de 1 vez
const reTT = (it) => (it.tiktok?.reagendado ? { reagendado: it.tiktok.reagendado } : {});
const itemTikTok = (it) => ({ ...it, legenda: legendaTikTok(it), data: it.tiktok?.data || new Date(Date.parse(it.data_aprovada ?? it.data) + ATRASO_TT).toISOString() });
function entradaTikTok(itT) {
  const url = (a) => `${MIDIA}/${encodeURI(a)}`;
  const videos = itT.arquivos.filter((a) => /\.mp4$/i.test(a));
  const assets = videos.length // vídeo (Reel) ou, sem vídeo, foto/carrossel do TikTok (modo foto)
    ? videos.map((a) => ({ video: { url: url(a), metadata: { thumbnailOffset: Math.round((itT.capa_s ?? 3.2) * 1000) } } }))
    : itT.arquivos.filter((a) => /\.(jpe?g|png)$/i.test(a)).map((a) => ({ image: { url: url(a), metadata: { altText: itT.alt || itT.tema || 'CoinPilot' } } }));
  return { text: itT.legenda, channelId: CANAL_TT, schedulingType: 'automatic', mode: 'customScheduled', needsApproval: false, dueAt: new Date(itT.data).toISOString(), assets };
}
// Arquivos que já saíram no Instagram antes do TikTok ser ligado: nunca vão para o TikTok.
function novoParaTikTok(it, aprovacoes, fila) {
  const a = aprovacoes.itens?.[it.id];
  if (!a?.aprovado_em || Date.parse(a.aprovado_em) < TT_DESDE) return false;
  const antigos = new Set(fila.itens.filter((i) => i !== it && i.estado === 'publicado' && Date.parse(i.data) < TT_DESDE).flatMap((i) => i.arquivos || []));
  return !(it.arquivos || []).some((f) => antigos.has(f));
}

const fila = JSON.parse(readFileSync(FILA, 'utf8'));
const GRADE = JSON.parse(readFileSync(resolve(RAIZ, 'conteudo/grade.json'), 'utf8'));
const CONFIG = existsSync(resolve(RAIZ, 'conteudo/config.json')) ? JSON.parse(readFileSync(resolve(RAIZ, 'conteudo/config.json'), 'utf8')) : { aprovacao: 'manual', pausado: false };
// 1) o que já está agendado no Buffer (dedup e limite da fila)
let idsNoBufferInicial;
const agendados = TESTE ? [] : (await gql(Q_AGENDADOS, { org: BUFFER_ORG, canal: BUFFER_CANAL })).posts.edges.map((e) => e.node);
idsNoBufferInicial = new Set(agendados.map((p) => p.id));
const iso = (d) => new Date(d).toISOString();
const jaNoBuffer = new Map(agendados.filter((p) => idsNoBufferInicial.has(p.id)).map((p) => [`${iso(p.dueAt)}|${(p.text || '').slice(0, 60)}`, p.id]));
// 03/12/2026: item marcado "ja-agendado" (post achado no Buffer sem id guardado) recebe o id real, senão nunca vira "publicado".
for (const it of fila.itens) {
  if (it.buffer_id !== 'ja-agendado') continue;
  const inp = entrada(it), id = jaNoBuffer.get(`${inp.dueAt}|${(inp.text || '').slice(0, 60)}`);
  if (id) Object.assign(it, { buffer_id: id, chave: chave(it), agendado_em: it.agendado_em || new Date().toISOString() });
}
const aprovacoes = lerAprovacoes(resolve(RAIZ, 'conteudo/aprovacoes.json'));
const avisos = [];
// 1b) TRAVA DE APROVAÇÃO: post nosso no Buffer sem aprovação válida do proprietário (ou alterado depois dela) sai do Buffer.
let removidos = 0;
const idsNoBuffer = new Set(agendados.map((p) => p.id));
// 1a) VERSÃO ANTIGA (03/12/2026): conteúdo refeito (enviar_revisao) traz os ids da versão anterior no Buffer, no Instagram
// e no TikTok. Apaga antes de tudo, para a versão velha nunca sair e o post novo não ser confundido com o antigo.
let vivosTT = null;
for (const it of fila.itens) {
  if (!it.buffer_antigos?.length) continue;
  if (TESTE) { console.log('[teste] apagaria a versão antiga de', it.id, it.buffer_antigos.join(',')); continue; }
  const resta = [];
  // Só apaga o que ainda está agendado (Instagram ou TikTok). Id que já saiu da fila (apagado, enviado) dá
  // VoidMutationError no deletePost: conta como resolvido (alarme falso de 03/12/2026).
  vivosTT ??= CANAL_TT ? new Set((await gql(Q_AGENDADOS, { org: BUFFER_ORG, canal: CANAL_TT })).posts.edges.map((e) => e.node.id)) : new Set();
  for (const id of it.buffer_antigos) {
    if (!idsNoBuffer.has(id) && !vivosTT.has(id)) { for (const [k, v] of jaNoBuffer) if (v === id) jaNoBuffer.delete(k); continue; }
    try {
      const r = (await gql(M_APAGAR, { input: { id } })).deletePost;
      if (!r || (/Failure|Error/.test(r.__typename) && !/NotFound/i.test(r.__typename))) throw new Error(r?.__typename || 'sem resposta');
    } catch (e) { if (!/not ?found/i.test(String(e.message))) { resta.push(id); alertas.push(`${it.id}: versão antiga ${id} não saiu do Buffer (${String(e.message).slice(0, 120)}); tirar à mão`); continue; } }
    idsNoBuffer.delete(id);
    for (const [k, v] of jaNoBuffer) if (v === id) jaNoBuffer.delete(k);
  }
  if (resta.length) it.buffer_antigos = resta; else delete it.buffer_antigos;
}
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
// 1c) PAUSA ADMINISTRATIVA (conteudo/config.json "pausado": true): tira do Buffer o que está agendado e não agenda nada.
if (CONFIG.pausado) {
  for (const it of fila.itens) {
    if (it.estado !== 'agendado' || !it.buffer_id || !idsNoBuffer.has(it.buffer_id) || TESTE) continue;
    try {
      const r = (await gql(M_APAGAR, { input: { id: it.buffer_id } })).deletePost;
      if (!r || /Failure|Error/.test(r.__typename)) throw new Error(r?.__typename || 'sem resposta');
      idsNoBuffer.delete(it.buffer_id); delete it.buffer_id; delete it.chave; delete it.agendado_em; it.estado = 'aprovado';
    } catch (e) { alertas.push(`${it.id}: pausa pedida, mas não saiu do Buffer (${String(e.message).slice(0, 120)})`); }
  }
  avisos.push(`PUBLICAÇÕES PAUSADAS${CONFIG.pausa_motivo ? ': ' + CONFIG.pausa_motivo : ''}`);
}
// 1d) APROVAÇÃO AUTOMÁTICA (autorização permanente do Donelli, 01/12/2026; conteudo/config.json "aprovacao": "automatica").
// Chega aqui só o que já passou no QC técnico da produção e na revisão interna do diretor (rotina_producao liberar);
// o validar.mjs confere as regras comerciais e da plataforma. "ajustes_solicitados" (pedido do dono) não é aprovado sozinho.
let autoAprovados = 0;
if (CONFIG.aprovacao === 'automatica' && !CONFIG.pausado) {
  for (const it of fila.itens) {
    if (it.estado !== 'aguardando_aprovacao' || !it.data || Date.parse(it.data) < agora) continue;
    const erros = validarItem(it, MIDIA_DIR);
    if (erros.length) { it.estado = 'bloqueado'; it.erro = erros.join('; '); alertas.push(`${it.id}: bloqueado na aprovação automática (${it.erro})`); continue; }
    aprovacoes.itens[it.id] = { hash: hashItem(it, MIDIA_DIR), por: `aprovação interna automática (QC + revisão do diretor); ${CONFIG.autorizacao}`, aprovado_em: new Date().toISOString(), automatica: true };
    it.estado = 'aprovado'; autoAprovados++;
  }
  if (autoAprovados && !TESTE) writeFileSync(resolve(RAIZ, 'conteudo/aprovacoes.json'), JSON.stringify(aprovacoes, null, 1));
}
let naFila = idsNoBuffer.size, criados = 0;
for (const it of fila.itens.sort((a, b) => Date.parse(a.data) - Date.parse(b.data))) {
  if (CONFIG.pausado) break;
  if (it.estado !== 'aprovado' || it.buffer_id) continue;
  if (!aprovacaoValida(it, aprovacoes, MIDIA_DIR)) { it.estado = 'aguardando_aprovacao'; continue; } // "aprovado" sem registro válido não passa
  const quando = Date.parse(it.data);
  if (quando < agora + 10 * 60000 || quando > agora + JANELA_H * 3600000) continue;
  if (naFila >= MAX_NA_FILA) break;
  const erros = validarItem(it, MIDIA_DIR);
  if (erros.length) { it.estado = 'bloqueado'; it.erro = erros.join('; '); alertas.push(`${it.id}: bloqueado (${it.erro})`); continue; }
  const inp = entrada(it);
  const idExistente = jaNoBuffer.get(`${inp.dueAt}|${(inp.text || '').slice(0, 60)}`);
  if (idExistente) { Object.assign(it, { estado: 'agendado', buffer_id: idExistente, chave: chave(it), agendado_em: new Date().toISOString() }); continue; }
  if (TESTE) { console.log(`[teste] agendaria ${it.id} (${it.tipo}) para ${inp.dueAt} com ${inp.assets.length} mídia(s)`); criados++; continue; }
  if (!(await midiaNoAr(it.arquivos))) { avisos.push(`${it.id}: mídia ainda não publicada no GitHub Pages; agenda na próxima rodada`); continue; }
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
  const textosEnviados = new Set(fim.filter((p) => p.status === 'sent' && p.text).map((p) => p.text.slice(0, 60)));
  for (const it of fila.itens) {
    if (it.estado !== 'agendado' || !it.buffer_id || it.buffer_id === 'ja-agendado') continue;
    // Publicado = o Buffer devolveu o link do post no Instagram. "Enviado" sem link não conta (01/12/2026).
    const env = enviados.get(it.buffer_id);
    if (env) {
      if (env.externalLink) { it.estado = 'publicado'; it.publicado_em = new Date().toISOString(); it.link = env.externalLink; delete it.sem_link_desde; continue; }
      it.sem_link_desde ??= new Date().toISOString();
      if (agora - Date.parse(it.sem_link_desde) > 3 * 3600000) alertas.push(`${it.id}: o Buffer diz enviado, mas sem link do Instagram há mais de 3 h (conferir o perfil)`);
      else avisos.push(`${it.id}: enviado pelo Buffer, aguardando o link do Instagram`);
      continue;
    }
    const doBuffer = comErro.has(it.buffer_id);
    if (!doBuffer && !(Date.parse(it.data) < agora - 2 * 3600000 && !aindaAgendados.has(it.buffer_id))) continue;
    const motivo = doBuffer ? 'o Buffer não conseguiu publicar' : 'não publicado 2 h após o horário';
    (it.falhas ??= []).push({ quando: new Date().toISOString(), horario: it.data, motivo });
    // Reagendamento seguro: UMA vez, mesmo conteúdo aprovado (hash preso ao horário aprovado), próximo horário livre do
    // mesmo tipo na grade, e só se nenhum post com a mesma legenda já saiu (evita duplicar).
    const jaSaiu = it.tipo !== 'story' && it.legenda && textosEnviados.has(it.legenda.slice(0, 60));
    const nova = !it.reagendado && !jaSaiu && aprovacaoValida(it, aprovacoes, MIDIA_DIR) ? proximoHorarioLivre(it) : null;
    delete it.buffer_id; delete it.chave; delete it.agendado_em;
    if (nova) {
      it.data_aprovada ??= it.data; it.reagendado = { de: it.data, para: nova, motivo, em: new Date().toISOString() };
      it.data = nova; it.estado = 'aprovado';
      alertas.push(`${it.id}: ${motivo}; reagendado 1 vez para ${brt(nova)} (Brasília)`);
    } else {
      it.estado = 'erro'; it.erro = motivo + (jaSaiu ? ' (post igual já saiu: não reagendado)' : it.reagendado ? ' (já reagendado 1 vez)' : '');
      alertas.push(`${it.id}: ${it.erro}`);
    }
  }
}
// 2b) TikTok (só com BUFFER_CANAL_TIKTOK): mesmos Reels aprovados, horário +ATRASO_TT, legenda adaptada, estado próprio.
let criadosTT = 0, naFilaTT = 0;
if (CANAL_TT) {
  const agTT = TESTE ? [] : (await gql(Q_AGENDADOS, { org: BUFFER_ORG, canal: CANAL_TT })).posts.edges.map((e) => e.node);
  const idsTT = new Set(agTT.map((p) => p.id)); naFilaTT = idsTT.size;
  const jaTT = new Map(agTT.map((p) => [`${iso(p.dueAt)}|${(p.text || '').slice(0, 60)}`, p.id]));
  // trava: sem aprovação válida (ou pausa administrativa) = sai do TikTok também
  for (const it of fila.itens) {
    const t = it.tiktok; if (!t?.buffer_id || t.estado !== 'agendado') continue;
    if (!CONFIG.pausado && aprovacaoValida(it, aprovacoes, MIDIA_DIR)) continue;
    if (TESTE) { console.log('[teste] TikTok: tiraria do Buffer', it.id); continue; }
    try { if (idsTT.has(t.buffer_id)) { const r = (await gql(M_APAGAR, { input: { id: t.buffer_id } })).deletePost; if (!r || /Failure|Error/.test(r.__typename)) throw new Error(r?.__typename || 'sem resposta'); idsTT.delete(t.buffer_id); naFilaTT--; }
      it.tiktok = { estado: 'pendente' };
    } catch (e) { alertas.push(`${it.id}: TikTok sem aprovação/pausado e não saiu do Buffer (${String(e.message).slice(0, 120)})`); }
  }
  for (const it of [...fila.itens].sort((a, b) => Date.parse(a.data) - Date.parse(b.data))) {
    if (CONFIG.pausado) break;
    if (!['reel', 'post', 'carrossel'].includes(it.tipo) || !['aprovado', 'agendado', 'publicado'].includes(it.estado) || ['agendado', 'publicado', 'erro'].includes(it.tiktok?.estado)) continue;
    if (!aprovacaoValida(it, aprovacoes, MIDIA_DIR) || !novoParaTikTok(it, aprovacoes, fila)) continue;
    const itT = itemTikTok(it); const quando = Date.parse(itT.data);
    if (quando < agora + 10 * 60000 || quando > agora + JANELA_H * 3600000) continue;
    if (naFilaTT >= MAX_NA_FILA) break;
    const erros = validarItem(itT, MIDIA_DIR);
    if (erros.length) { it.tiktok = { estado: 'erro', erro: erros.join('; ') }; alertas.push(`${it.id}: TikTok bloqueado (${it.tiktok.erro})`); continue; }
    const inp = entradaTikTok(itT);
    const idTT = jaTT.get(`${inp.dueAt}|${(inp.text || '').slice(0, 60)}`);
  if (idTT) { it.tiktok = { estado: 'agendado', data: inp.dueAt, buffer_id: idTT, agendado_em: new Date().toISOString(), ...reTT(it) }; continue; }
    if (TESTE) { console.log(`[teste] TikTok: agendaria ${it.id} para ${inp.dueAt} (${brt(inp.dueAt)} Brasília) com ${inp.assets.length} vídeo(s); legenda: ${JSON.stringify(inp.text.slice(0, 90))}…`); criadosTT++; continue; }
    if (!(await midiaNoAr(itT.arquivos))) { avisos.push(`${it.id}: TikTok espera a mídia sair no GitHub Pages`); continue; }
    try {
      const r = (await gql(M_CRIAR, { input: inp })).createPost;
      if (r.message) throw new Error(r.message);
      it.tiktok = { estado: 'agendado', data: inp.dueAt, buffer_id: r.post.id, agendado_em: new Date().toISOString(), ...reTT(it) }; naFilaTT++; criadosTT++;
    } catch (e) { const n = (it.tiktok?.tentativas || 0) + 1; it.tiktok = { estado: n >= 3 ? 'erro' : 'pendente', tentativas: n, erro: String(e.message).slice(0, 200), ...reTT(it) }; alertas.push(`${it.id}: TikTok falha ao agendar (${it.tiktok.erro})`); }
  }
  if (!TESTE) { // conferência: publicado (com link) ou erro
    const fimTT = (await gql(Q_ENVIADOS, { org: BUFFER_ORG, canal: CANAL_TT })).posts.edges.map((e) => e.node);
    const porId = new Map(fimTT.map((p) => [p.id, p]));
    for (const it of fila.itens) {
      const t = it.tiktok; if (t?.estado !== 'agendado' || !t.buffer_id || t.buffer_id === 'ja-agendado') continue;
      const p = porId.get(t.buffer_id);
      if (p?.status === 'sent' && p.externalLink) { Object.assign(t, { estado: 'publicado', publicado_em: new Date().toISOString(), link: p.externalLink }); continue; }
      const falhou = p?.status === 'error';
      if (!falhou && !(Date.parse(t.data) < agora - 2 * 3600000 && !p && !idsTT.has(t.buffer_id))) continue;
      const motivo = falhou ? 'o Buffer não conseguiu publicar no TikTok' : 'não publicado 2 h após o horário';
      // 03/12/2026 (Donelli: recuperar agendamentos perdidos de forma controlada): reagenda UMA vez, só quando o Buffer
      // devolveu erro explícito (post que sumiu sem status pode ter saído: nunca reenviado), aprovação ainda válida,
      // no próximo horário da grade +ATRASO_TT sem outro post do TikTok a menos de 1 h.
      const nova = falhou && !t.reagendado && aprovacaoValida(it, aprovacoes, MIDIA_DIR) ? proximoHorarioTikTok(it) : null;
      if (nova) {
        it.tiktok = { estado: 'pendente', data: nova, reagendado: { de: t.data, para: nova, motivo, em: new Date().toISOString(), buffer_id_antigo: t.buffer_id } };
        alertas.push(`${it.id}: TikTok ${motivo}; reagendado 1 vez para ${brt(nova)} (Brasília)`);
      } else {
        Object.assign(t, { estado: 'erro', erro: motivo + (t.reagendado ? ' (já reagendado 1 vez)' : '') });
        alertas.push(`${it.id}: TikTok ${t.erro}`);
      }
    }
  }
}
// 3) Monitor da grade (01/12/2026): próximas 48 h contra conteudo/grade.json, registro de publicadas/perdidas e aviso
// (uma vez por dia, por e-mail do GitHub) quando falta conteúdo aprovado para a meta do dia.
// function (e não const): o reagendamento das seções 2 e 2b chama proximoHorarioLivre antes desta linha (TDZ)
function ativo(i) { return ['aprovado', 'agendado', 'publicado'].includes(i.estado); }
function familia(i) { return i.tipo === 'reel' ? 'reel' : i.tipo === 'story' ? 'story' : 'imagem'; }
function brt(d) { return new Date(Date.parse(d) + GRADE.utc_offset_h * 3600000).toISOString().slice(0, 16).replace('T', ' '); }
function slotsDoDia(diaBrt, fam) { return GRADE[fam].map((h) => new Date(`${diaBrt}T${h}:00.000Z`).getTime() - GRADE.utc_offset_h * 3600000); }
function proximoHorarioLivre(it) {
  const fam = familia(it); if (fam === 'story') return new Date(agora + 30 * 60000).toISOString();
  const ocupados = fila.itens.filter((i) => i !== it && ativo(i)).map((i) => Date.parse(i.data));
  for (let d = 0; d < 3; d++) {
    const dia = brt(new Date(agora + d * 86400000).toISOString()).slice(0, 10);
    for (const t of slotsDoDia(dia, fam)) if (t > agora + 40 * 60000 && !ocupados.some((o) => Math.abs(o - t) < 60 * 60000)) return new Date(t).toISOString();
  }
  return null;
}
function proximoHorarioTikTok(it) {
  const fam = familia(it); if (fam === 'story') return null;
  const ocupados = fila.itens.filter((i) => i !== it && ['agendado', 'publicado', 'pendente'].includes(i.tiktok?.estado) && i.tiktok.data).map((i) => Date.parse(i.tiktok.data));
  for (let d = 0; d < 3; d++) {
    const dia = brt(new Date(agora + d * 86400000).toISOString()).slice(0, 10);
    for (const s of slotsDoDia(dia, fam)) { const t = s + ATRASO_TT; if (t > agora + 40 * 60000 && !ocupados.some((o) => Math.abs(o - t) < 60 * 60000)) return new Date(t).toISOString(); }
  }
  return null;
}
{
  const tol = (GRADE.tolerancia_minutos || 45) * 60000;
  const hoje = brt(new Date(agora).toISOString()).slice(0, 10);
  const dias = [0, 1, 2].map((d) => brt(new Date(agora + d * 86400000).toISOString()).slice(0, 10));
  const slots = [];
  for (const dia of dias) for (const fam of ['imagem', 'reel']) for (const t of slotsDoDia(dia, fam)) {
    if (t < agora - 3600000 || t > agora + 48 * 3600000) continue;
    const it = fila.itens.find((i) => ativo(i) && familia(i) === fam && Math.abs(Date.parse(i.data) - t) < tol);
    slots.push({ horario: brt(new Date(t).toISOString()), tipo: fam, item: it?.id || null, estado: it?.estado || 'VAZIO' });
  }
  slots.sort((a, b) => a.horario.localeCompare(b.horario));
  const porDia = {};
  for (const dia of dias) {
    const doDia = fila.itens.filter((i) => ativo(i) && brt(i.data).startsWith(dia));
    porDia[dia] = { reel: doDia.filter((i) => familia(i) === 'reel').length, imagem: doDia.filter((i) => familia(i) === 'imagem').length, meta: GRADE.meta_dia };
  }
  const pendentes = fila.itens.filter((i) => ['aguardando_aprovacao', 'ajustes_solicitados'].includes(i.estado)).map((i) => i.id);
  writeFileSync(resolve(RAIZ, 'relatorios', 'grade_48h.json'), JSON.stringify({ quando: new Date().toISOString(), fuso: 'Brasília (UTC-3)', por_dia: porDia, aguardando_aprovacao: pendentes, slots }, null, 1));
  const reg = { quando: new Date().toISOString(), publicados: [], perdidos: [], reagendados: [] };
  for (const i of fila.itens) {
    if (i.estado === 'publicado') reg.publicados.push({ id: i.id, tipo: i.tipo, horario: brt(i.data), link: i.link || null });
    if (i.estado === 'erro' || i.estado === 'bloqueado') reg.perdidos.push({ id: i.id, tipo: i.tipo, horario: brt(i.data), motivo: i.erro || i.estado });
    if (i.reagendado) reg.reagendados.push({ id: i.id, de: brt(i.reagendado.de), para: brt(i.reagendado.para), motivo: i.reagendado.motivo });
  }
  writeFileSync(resolve(RAIZ, 'relatorios', 'registro_publicacoes.json'), JSON.stringify(reg, null, 1));
  // falta de conteúdo: avisa (falha da execução = e-mail) uma vez por dia, para hoje e amanhã
  const ESTADO = resolve(RAIZ, 'relatorios', 'monitor_estado.json');
  const est = existsSync(ESTADO) ? JSON.parse(readFileSync(ESTADO, 'utf8')) : { avisados: {} };
  for (const dia of dias.slice(0, 2)) {
    const p = porDia[dia]; const falta = [];
    if (p.reel < GRADE.meta_dia.reel) falta.push(`${GRADE.meta_dia.reel - p.reel} Reel(s)`);
    if (p.imagem < GRADE.meta_dia.imagem) falta.push(`${GRADE.meta_dia.imagem - p.imagem} imagem(ns)`);
    if (!falta.length) continue;
    const msg = `${dia}: faltam ${falta.join(' e ')} aprovados para a meta (${p.reel} Reel, ${p.imagem} imagem)`;
    avisos.push(msg);
    if (est.avisados[dia] !== msg && (dia !== hoje || p.reel === 0)) { alertas.push('falta de conteúdo: ' + msg); est.avisados[dia] = msg; }
  }
  for (const k of Object.keys(est.avisados)) if (k < hoje) delete est.avisados[k];
  writeFileSync(ESTADO, JSON.stringify(est, null, 1));
}
if (!TESTE || process.argv.includes('--gravar')) writeFileSync(FILA, JSON.stringify(fila, null, 1));
mkdirSync(resolve(RAIZ, 'relatorios'), { recursive: true });
writeFileSync(resolve(RAIZ, 'relatorios', 'ultima_execucao.json'), JSON.stringify({ quando: new Date().toISOString(), teste: TESTE, modo: CONFIG.pausado ? 'pausado' : CONFIG.aprovacao, auto_aprovados: autoAprovados, criados, removidos_sem_aprovacao: removidos, naFila, ...(CANAL_TT ? { tiktok: { criados: criadosTT, na_fila: naFilaTT, atraso_min: ATRASO_TT / 60000 } } : {}), alertas, avisos }, null, 1));
console.log(`${TESTE ? 'MODO TESTE: ' : ''}${removidos} removido(s) sem aprovação; ${criados} agendado(s); ${naFila} na fila do Buffer; ${CANAL_TT ? `TikTok: ${criadosTT} agendado(s), ${naFilaTT} na fila; ` : ''}${alertas.length} alerta(s).`);
for (const a of alertas) console.error('ALERTA', a);
for (const a of avisos) console.log('AVISO', a);
// 02/12/2026: quem decide se a execução falha (e-mail do GitHub) é o rodar.mjs, que classifica e junta os problemas.
export const resultado = { alertas, avisos };
