// Verificações antes de agendar qualquer item (vale para Buffer e para a API da Meta).
// Bloqueia: AliExpress, links fora do site oficial, dados pessoais, promessas de ganho, preço desatualizado,
// mídia ausente/grande demais, legenda/hashtags acima do limite do Instagram e parceiros sem autorização.
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

export const PRECOS_VALIDOS = ['49,99', '79,99', '19,99', '6,00', '0,99']; // Standard, Premium, oferta Standard/Premium(49,99), Moedas, taxa
const LINK_OK = /^(https?:\/\/)?(www\.)?coinpilot\.com\.br(\/[^\s]*)?$/i;

export function validarItem(it, raizMidia) {
  const erros = [];
  const leg = String(it.legenda || '');
  const tudo = `${leg} ${it.tema || ''}`;
  if (/ali\s*express|aliexpress|#ali\b/i.test(tudo)) erros.push('cita AliExpress');
  for (const u of leg.match(/(https?:\/\/\S+|www\.\S+|\b[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,6}\b(\/\S*)?)/gi) || []) {
    if (!LINK_OK.test(u.replace(/[).,!?]+$/, ''))) erros.push(`link não permitido: ${u}`);
  }
  for (const e of leg.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) || []) if (e.toLowerCase() !== 'suporte@coinpilot.com.br') erros.push('e-mail pessoal na legenda');
  if (/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b|\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/.test(leg)) erros.push('parece CPF/CNPJ');
  if (/(\(?\d{2}\)?\s?9?\d{4}[-\s]?\d{4})/.test(leg)) erros.push('parece telefone');
  if (/(renda (extra )?garantida|ganhe dinheiro|lucro garantido|fique rico|dinheiro f[aá]cil|ganho garantido)/i.test(tudo)) erros.push('promessa de ganho');
  for (const p of leg.match(/R\$\s?\d+(,\d{2})?/g) || []) if (!PRECOS_VALIDOS.includes(p.replace(/R\$\s?/, ''))) erros.push(`preço desatualizado: ${p}`);
  if (leg.length > 2200) erros.push('legenda acima de 2.200 caracteres');
  if ((leg.match(/#\w+/g) || []).length > 30) erros.push('mais de 30 hashtags');
  if (it.parceiro && it.parceiro_autorizado !== true) erros.push('parceiro sem autorização registrada');
  const arqs = it.arquivos || [];
  if (!arqs.length) erros.push('sem mídia');
  if (it.tipo === 'carrossel' && (arqs.length < 2 || arqs.length > 10)) erros.push('carrossel precisa de 2 a 10 mídias');
  for (const a of arqs) {
    const f = resolve(raizMidia, a);
    if (!existsSync(f)) { erros.push(`mídia não encontrada: ${a}`); continue; }
    const mb = statSync(f).size / 1048576;
    if (/\.mp4$/i.test(a) ? mb > 100 : mb > 8) erros.push(`mídia grande demais (${mb.toFixed(1)} MB): ${a}`);
  }
  if (Number.isNaN(Date.parse(it.data))) erros.push('data inválida');
  return erros;
}
