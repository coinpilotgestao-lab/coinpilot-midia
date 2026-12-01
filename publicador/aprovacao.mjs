// Aprovação individual obrigatória (decisão do proprietário, 30/11/2026): nada vai para o Buffer nem é publicado sem
// aprovação explícita dele, item por item. A aprovação fica em conteudo/aprovacoes.json e é presa ao CONTEÚDO: hash
// de cada arquivo de mídia + legenda + texto alternativo + tipo + data/horário + capa. Mudou qualquer coisa depois de
// aprovado (vídeo, imagem, legenda, hashtag, capa ou horário) = aprovação inválida = volta para "aguardando aprovação".
// Vale também para o TikTok quando a conta existir.
// Status: aguardando_aprovacao | ajustes_solicitados | aprovado | agendado | publicado (técnicos: bloqueado, erro).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const STATUS = ['aguardando_aprovacao', 'ajustes_solicitados', 'aprovado', 'agendado', 'publicado'];

export function hashItem(it, raizMidia) {
  const h = createHash('sha256');
  // data_aprovada: horário que o proprietário aprovou. Só o reagendamento seguro do buffer.mjs (falha de publicação,
  // 1 vez) muda it.data e guarda o original aqui; o conteúdo continua preso ao hash.
  const d = it.data_aprovada ?? it.data;
  h.update(JSON.stringify([it.id, it.tipo, d ? new Date(d).toISOString() : null, it.legenda || '', it.alt || '', it.capa_s ?? null, it.rede || 'instagram']));
  for (const a of it.arquivos || []) {
    const f = resolve(raizMidia, a);
    h.update(`|${a}|`);
    h.update(existsSync(f) ? createHash('sha256').update(readFileSync(f)).digest('hex') : 'AUSENTE');
  }
  return h.digest('hex');
}

export function lerAprovacoes(arq) {
  return existsSync(arq) ? JSON.parse(readFileSync(arq, 'utf8')) : { itens: {} };
}

// Aprovação válida = registro do proprietário com hash igual ao conteúdo atual. O campo "estado" sozinho NÃO libera.
export function aprovacaoValida(it, aprovacoes, raizMidia) {
  const a = aprovacoes.itens?.[it.id];
  if (!a || !a.hash || !a.por || !a.aprovado_em) return false;
  return a.hash === hashItem(it, raizMidia);
}
