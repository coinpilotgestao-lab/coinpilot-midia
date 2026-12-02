// Executor do agendador (02/12/2026, pedido do proprietário após os e-mails "All jobs have failed"):
// roda o buffer.mjs, CLASSIFICA cada problema e decide se a execução deve falhar (o GitHub avisa por e-mail).
// Causa das falhas de 01–02/12: o buffer.mjs saía com erro por qualquer alerta, inclusive "falta de conteúdo"
// (que não é falha técnica) e repetia o e-mail a cada mudança na contagem do dia.
//
// Tipos e regra do e-mail (falha da execução):
// - sem_conteudo / qc_reprovado / ja_publicado: NUNCA falham a execução (ficam em relatorios/saude.json; o Golden avisa
//   pelo gancho local e produz/repõe o conteúdo).
// - autenticacao (token/permissão do Buffer): falha na 1ª vez e depois no máximo 1 vez por dia enquanto durar.
// - limite_plataforma (429, limite da fila): nova tentativa na próxima hora; falha só se durar 3 execuções seguidas,
//   depois no máximo 1 vez por dia.
// - falha_publicacao (o Buffer não publicou um post): falha 1 vez por post (o buffer.mjs já reagenda uma vez).
// - tecnica (exceção, rede, código): nova tentativa na próxima hora; falha se repetir 2 execuções seguidas, depois 1 vez/dia.
// Cada problema vira um incidente em relatorios/incidentes.json (primeira/última vez, execuções seguidas, último aviso);
// quando some, vai para o histórico com a data da resolução. Nada aqui desliga alertas: só junta e tira repetição.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REL = resolve(RAIZ, 'relatorios');
const INCID = resolve(REL, 'incidentes.json');
const SAUDE = resolve(REL, 'saude.json');
const agora = new Date();
const dia = new Date(agora.getTime() - 3 * 3600000).toISOString().slice(0, 10); // dia em Brasília

export function classificar(msg) {
  const m = String(msg);
  if (/falta de conte[uú]do/i.test(m)) return 'sem_conteudo';
  if (/reprovad|controle de qualidade|\bQC\b|valida[cç][aã]o/i.test(m)) return 'qc_reprovado';
  if (/j[aá] publicad|duplicad/i.test(m)) return 'ja_publicado';
  if (/\b401\b|\b403\b|unauthori[sz]ed|forbidden|token|autentica|credencia|permiss|not authenticated|invalid (api )?key/i.test(m)) return 'autenticacao';
  if (/\b429\b|limite de requisi|rate.?limit|too many|limite da fila|queue limit/i.test(m)) return 'limite_plataforma';
  if (/n[aã]o conseguiu publicar|n[aã]o publicado|TikTok/i.test(m)) return 'falha_publicacao';
  return 'tecnica';
}
const NUNCA_FALHA = new Set(['sem_conteudo', 'qc_reprovado', 'ja_publicado']);
const SEGUIDAS_PARA_FALHAR = { autenticacao: 1, limite_plataforma: 3, falha_publicacao: 1, tecnica: 2 };

/** Decide, com o estado anterior, quais incidentes geram e-mail agora. Puro (testável). */
export function decidir(estado, problemas, quando = agora.toISOString(), hoje = dia) {
  const ativos = {}, avisar = [];
  const historico = [...(estado.historico || [])];
  for (const p of problemas) {
    const k = `${p.tipo}|${p.msg.replace(/\d{2}:\d{2}(:\d{2})?/g, '').slice(0, 160)}`;
    if (ativos[k]) continue;
    const ant = estado.ativos?.[k];
    const inc = { tipo: p.tipo, msg: p.msg.slice(0, 300), primeira: ant?.primeira || quando, ultima: quando, seguidas: (ant?.seguidas || 0) + 1, avisado_em: ant?.avisado_em || null };
    if (!NUNCA_FALHA.has(p.tipo) && inc.seguidas >= SEGUIDAS_PARA_FALHAR[p.tipo]) {
      const jaAvisadoHoje = inc.avisado_em && inc.avisado_em.slice(0, 10) === hoje;
      const umaVezSo = p.tipo === 'falha_publicacao' && inc.avisado_em;
      if (!jaAvisadoHoje && !umaVezSo) { inc.avisado_em = quando; avisar.push(inc); }
    }
    ativos[k] = inc;
  }
  for (const [k, v] of Object.entries(estado.ativos || {})) if (!ativos[k]) historico.push({ ...v, resolvido_em: quando });
  return { estado: { ativos, historico: historico.slice(-60) }, avisar };
}

async function principal() {
  let alertas = [], avisos = [], erro = null;
  try {
    const m = await import('./buffer.mjs');
    alertas = m.resultado?.alertas ?? []; avisos = m.resultado?.avisos ?? [];
  } catch (e) {
    erro = String(e?.message || e).replace(/Bearer\s+\S+/gi, 'Bearer ***').slice(0, 300); // nunca registra credencial
  }
  const problemas = [...alertas.map((a) => ({ tipo: classificar(a), msg: String(a) })), ...(erro ? [{ tipo: classificar(erro), msg: erro }] : [])];
  mkdirSync(REL, { recursive: true });
  const anterior = existsSync(INCID) ? JSON.parse(readFileSync(INCID, 'utf8')) : { ativos: {}, historico: [] };
  const { estado, avisar } = decidir(anterior, problemas);
  writeFileSync(INCID, JSON.stringify(estado, null, 1));
  const status = avisar.length ? 'falha' : problemas.some((p) => !NUNCA_FALHA.has(p.tipo)) ? 'instavel' : problemas.length || avisos.length ? 'aviso' : 'ok';
  writeFileSync(SAUDE, JSON.stringify({ quando: agora.toISOString(), status, erro_execucao: erro, problemas, avisos, emails_nesta_execucao: avisar.map((a) => `${a.tipo}: ${a.msg}`) }, null, 1));
  for (const p of problemas) console.log(`PROBLEMA [${p.tipo}] ${p.msg}`);
  if (avisar.length) {
    console.error(`FALHA CONSOLIDADA (${avisar.length}): ` + avisar.map((a) => `[${a.tipo}] ${a.msg} (desde ${a.primeira}, ${a.seguidas} execução(ões) seguidas)`).join(' | '));
    process.exitCode = 1;
  } else console.log(`Execução ${status}: ${problemas.length} problema(s) registrado(s) sem e-mail (repetição ou aviso operacional).`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await principal();
