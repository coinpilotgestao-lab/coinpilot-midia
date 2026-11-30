// Aprovação pelo chat (decisão do proprietário, 30/11/2026): cada conteúdo ganha um código simples e o material completo
// vai direto no chat do Claude. O proprietário responde "Aprovo V01 e I01", "Ajustar V02: ...", "Não aprovo V03" e o
// Claude registra com aprovar.mjs (que aceita os códigos). A página de revisão continua só como arquivo complementar.
// Códigos: V = vídeo (Reel), I = imagem/carrossel, S = Story, C = capa de destaque, M = outros materiais (legenda, parceiros).
// O código fica no item, fora do hash da aprovação. O contador nunca volta: código nunca é reutilizado.
// Uso:
//   node publicador/chat.mjs pacote            -> dá código ao que falta e lista o que aguarda aprovação e ainda não foi ao chat
//   node publicador/chat.mjs pacote --todos    -> lista tudo que aguarda aprovação (mesmo o que já foi ao chat)
//   node publicador/chat.mjs enviado V01 I01   -> marca como enviado ao chat
//   node publicador/chat.mjs pendentes         -> resumo curto (para o gancho do chat)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FILA = resolve(RAIZ, 'conteudo/fila.json');
const MAT = resolve(RAIZ, 'conteudo/materiais.json');
const CONT = resolve(RAIZ, 'conteudo/codigos.json');
const PEND = ['aguardando_aprovacao', 'ajustes_solicitados'];

const ler = (f, pad) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : pad);
const prefixo = (it, material) => material ? (/^destaque_capa_/.test(it.id) ? 'C' : 'M') : it.tipo === 'reel' ? 'V' : it.tipo === 'story' ? 'S' : 'I';

export function carregar() {
  const fila = ler(FILA, { itens: [] }); const mat = ler(MAT, { itens: [] }); const cont = ler(CONT, {});
  return { fila, mat, cont };
}
export function salvar({ fila, mat, cont }) {
  writeFileSync(FILA, JSON.stringify(fila, null, 1)); writeFileSync(MAT, JSON.stringify(mat, null, 1)); writeFileSync(CONT, JSON.stringify(cont, null, 1));
}
// atribui código a todo item ativo que ainda não tem (ordem: data, depois id)
export function atribuir(dados) {
  const { fila, mat, cont } = dados; let novos = 0;
  const ativos = [...fila.itens.filter((i) => !['substituido'].includes(i.estado)).map((i) => [i, false]), ...mat.itens.map((m) => [m, true])]
    .sort((a, b) => String(a[0].data || '9').localeCompare(String(b[0].data || '9')) || a[0].id.localeCompare(b[0].id));
  for (const [it, m] of ativos) {
    if (it.codigo || (!m && it.estado === 'publicado')) continue;
    const p = prefixo(it, m); cont[p] = (cont[p] || 0) + 1; it.codigo = `${p}${String(cont[p]).padStart(2, '0')}`; novos++;
  }
  return novos;
}
// mapa código -> id (fila e materiais)
export function mapaCodigos({ fila, mat }) {
  const m = new Map();
  for (const i of [...fila.itens, ...mat.itens]) if (i.codigo) m.set(i.codigo.toUpperCase(), i.id);
  return m;
}
function duracao(f) {
  try { return Math.round(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString().trim())); } catch { return null; }
}
const brt = (d) => new Date(Date.parse(d) - 3 * 3600000).toISOString().replace(/^(\d+)-(\d+)-(\d+)T(\d+):(\d+).*/, '$3/$2/$1 às $4h$5');

export function ficha(it, material, aprov) {
  const arq = material ? (it.arquivos || []).map((a) => resolve(RAIZ, a)) : it.arquivos.map((a) => resolve(RAIZ, 'midia', a));
  const capa = !material && it.tipo === 'reel' ? resolve(RAIZ, 'revisao/capas', it.arquivos[0].replace(/\.mp4$/, '_capa.jpg')) : null;
  const titulo = material ? it.titulo : (it.titulo || it.ficha?.tema || it.alt || it.tema);
  const formato = material ? (it.tipo === 'legenda' ? 'texto (correção de legenda)' : 'material') : it.ficha?.formato || it.tipo;
  const d = !material && it.tipo === 'reel' ? duracao(arq[0]) : null;
  return {
    codigo: it.codigo, id: it.id, titulo, formato, serie: it.ficha?.serie || it.grupo || '',
    duracao_s: d, publicacao: material ? null : brt(it.data), estado: material ? (aprov?.itens?.[it.id] ? 'aprovado' : 'aguardando_aprovacao') : it.estado,
    nota_ajuste: it.nota_ajuste || null, legenda: material ? it.texto : it.legenda,
    arquivos: arq, capa: capa && existsSync(capa) ? capa : null, enviado_chat: it.enviado_chat || null,
    // o chat aceita até 30 MiB por arquivo: acima disso vai o link direto (GitHub Pages)
    grandes: arq.filter((f) => existsSync(f) && statSync(f).size > 29 * 1048576).map((f) => `https://coinpilotgestao-lab.github.io/coinpilot-midia/${relative(RAIZ, f).split(/[\\/]/).join('/')}`),
  };
}

export function pendentes(dados, todos = false) {
  const aprov = ler(resolve(RAIZ, 'conteudo/aprovacoes.json'), { itens: {} });
  const out = [];
  for (const it of dados.fila.itens) if (PEND.includes(it.estado) && (todos || !it.enviado_chat)) out.push(ficha(it, false, aprov));
  for (const m of dados.mat.itens) if (!aprov.itens?.[m.id] && !/futuro/.test(m.id) && (todos || !m.enviado_chat)) out.push(ficha(m, true, aprov));
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...args] = process.argv.slice(2);
  const dados = carregar();
  if (cmd === 'pacote') {
    const n = atribuir(dados); salvar(dados);
    const lista = pendentes(dados, args.includes('--todos'));
    writeFileSync(resolve(RAIZ, 'relatorios/pacote_chat.json'), JSON.stringify(lista, null, 1));
    console.log(`códigos novos: ${n} · no pacote: ${lista.length}`);
    for (const f of lista) console.log(`${f.codigo} — ${f.titulo} · ${f.formato}${f.duracao_s ? ` · ${f.duracao_s} s` : ''}${f.publicacao ? ` · ${f.publicacao}` : ''}${f.nota_ajuste ? ` · AJUSTE: ${f.nota_ajuste}` : ''}${f.grandes.length ? ` · LINK (>29 MB): ${f.grandes.join(' ')}` : ''}`);
  } else if (cmd === 'enviado') {
    const mapa = mapaCodigos(dados); const agora = new Date().toISOString();
    for (const c of args) {
      const id = mapa.get(c.toUpperCase()); if (!id) { console.log('código não existe:', c); continue; }
      const it = [...dados.fila.itens, ...dados.mat.itens].find((i) => i.id === id); it.enviado_chat = agora; console.log('enviado ao chat:', c, id);
    }
    salvar(dados);
  } else if (cmd === 'pendentes') {
    const lista = pendentes(dados, true);
    const naoEnv = lista.filter((f) => !f.enviado_chat);
    console.log(lista.length ? `Aguardando aprovação: ${lista.map((f) => f.codigo || '?').join(', ')}${naoEnv.length ? ` · ainda não enviados ao chat: ${naoEnv.map((f) => f.codigo || '?').join(', ')}` : ''}` : 'Nada aguardando aprovação.');
  } else console.log('comandos: pacote [--todos] | enviado <códigos> | pendentes');
}
