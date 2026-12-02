// Registro das decisões do PROPRIETÁRIO sobre cada conteúdo. Só é executado depois de uma mensagem explícita dele
// (aprovação ou pedido de ajuste), nunca por iniciativa da automação. Uso:
//   node publicador/aprovar.mjs status
//   node publicador/aprovar.mjs aprovar  --por "Donelli, chat 30/11 15:02" <id> [<id> ...]
//   node publicador/aprovar.mjs ajustes  --nota "trocar a capa" <id> [<id> ...]
//   node publicador/aprovar.mjs revogar  <id> [<id> ...]
//   node publicador/aprovar.mjs pausar   [--nota "motivo"]   |   retomar      (pausa administrativa, 01/12/2026)
// Desde 01/12/2026 a aprovação é automática (conteudo/config.json); "aprovar" manual continua valendo como registro extra.
// Em vez do id aceita o código do chat (V01, I01, S01, C01, M01), ver chat.mjs.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { aprovacaoValida, hashItem, lerAprovacoes } from './aprovacao.mjs';
import { validarItem } from './validar.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FILA = resolve(RAIZ, 'conteudo/fila.json');
const APROV = resolve(RAIZ, 'conteudo/aprovacoes.json');
const MIDIA = resolve(RAIZ, 'midia');
const fila = JSON.parse(readFileSync(FILA, 'utf8'));
const aprov = lerAprovacoes(APROV);
const [cmd, ...resto] = process.argv.slice(2);
const opc = (n) => { const i = resto.indexOf(n); if (i < 0) return undefined; const v = resto[i + 1]; resto.splice(i, 2); return v; };
const por = opc('--por'); const nota = opc('--nota');
const porId = new Map(fila.itens.map((i) => [i.id, i]));
// materiais fora do Buffer (correção de legenda, parceiros): arquivos relativos à raiz do repositório
const MAT = resolve(RAIZ, 'conteudo/materiais.json');
const materiais = existsSync(MAT) ? JSON.parse(readFileSync(MAT, 'utf8')).itens : [];
const ehMaterial = new Set(materiais.map((m) => m.id));
for (const m of materiais) porId.set(m.id, { id: m.id, tipo: m.tipo, legenda: m.texto, arquivos: m.arquivos, estado: 'material' });
const agora = new Date().toISOString();

if (cmd === 'status') {
  for (const m of materiais) console.log(`${(m.codigo || '   ').padEnd(4)} ${(aprov.itens[m.id] ? 'aprovado' : 'aguardando_aprovacao').padEnd(21)} ${aprov.itens[m.id]?.hash === hashItem(porId.get(m.id), RAIZ) ? 'OK ' : '-- '} ${m.id}`);
  for (const it of fila.itens) if (it.estado !== 'substituido') console.log(`${(it.codigo || '   ').padEnd(4)} ${it.estado.padEnd(21)} ${aprovacaoValida(it, aprov, MIDIA) ? 'OK ' : '-- '} ${it.id}`);
} else if (['aprovar', 'ajustes', 'revogar'].includes(cmd)) {
  if (cmd === 'aprovar' && !por) throw new Error('informe --por (quem aprovou e onde)');
  if (!resto.length) throw new Error('informe os ids ou códigos (V01, I01...)');
  // códigos simples do chat (V01, I02, C03...) viram o id do item
  const cod = new Map([...fila.itens, ...materiais].filter((i) => i.codigo).map((i) => [i.codigo.toUpperCase(), i.id]));
  for (let k = 0; k < resto.length; k++) if (/^[VISCM]\d+$/i.test(resto[k])) { const id = cod.get(resto[k].toUpperCase()); if (!id) throw new Error(`código não existe: ${resto[k]}`); resto[k] = id; }
  for (const id of resto) {
    const it = porId.get(id);
    if (!it) throw new Error(`id não existe na fila: ${id}`);
    if (it.estado === 'publicado') { console.log('já publicado, sem mudança:', id); continue; }
    if (ehMaterial.has(id)) {
      if (cmd === 'aprovar') aprov.itens[id] = { hash: hashItem(it, RAIZ), por, aprovado_em: agora, material: true };
      else { delete aprov.itens[id]; if (nota) aprov.ajustes = { ...(aprov.ajustes || {}), [id]: nota }; }
      console.log(cmd, id, '(material)'); continue;
    }
    if (cmd === 'aprovar') {
      const e = validarItem(it, MIDIA);
      if (e.length) { console.log('NÃO aprovado (falha na validação):', id, e.join('; ')); continue; }
      aprov.itens[id] = { hash: hashItem(it, MIDIA), por, aprovado_em: agora };
      it.estado = it.buffer_id ? 'agendado' : 'aprovado'; delete it.nota_ajuste;
    } else {
      delete aprov.itens[id];
      it.estado = cmd === 'ajustes' ? 'ajustes_solicitados' : 'aguardando_aprovacao';
      if (nota) it.nota_ajuste = nota;
    }
    console.log(cmd, id, '->', it.estado);
  }
  writeFileSync(APROV, JSON.stringify(aprov, null, 1));
  writeFileSync(FILA, JSON.stringify(fila, null, 1));
} else if (cmd === 'pausar' || cmd === 'retomar') {
  // Pausa administrativa (01/12/2026): o agendador tira do Buffer o que está agendado e não agenda nada até "retomar".
  const CFG = resolve(RAIZ, 'conteudo/config.json');
  const cfg = JSON.parse(readFileSync(CFG, 'utf8'));
  cfg.pausado = cmd === 'pausar'; cfg.pausa_motivo = cmd === 'pausar' ? (nota || 'pausa administrativa') : null; cfg.pausa_em = cmd === 'pausar' ? agora : null;
  writeFileSync(CFG, JSON.stringify(cfg, null, 1) + '\n');
  console.log(cmd === 'pausar' ? `PAUSADO (${cfg.pausa_motivo}). Faça commit e push: o agendador aplica na hora.` : 'Publicações retomadas. Faça commit e push.');
} else {
  console.log('comandos: status | aprovar --por "..." <ids> | ajustes --nota "..." <ids> | revogar <ids> | pausar [--nota "motivo"] | retomar');
}
