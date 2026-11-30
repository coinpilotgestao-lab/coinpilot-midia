// Gera revisao/index.html: página para o PROPRIETÁRIO ver tudo completo (vídeo inteiro, capa, imagens, carrossel,
// legenda e hashtags) e marcar Aprovar / Pedir ajuste em lote. A página NÃO aprova nada sozinha: ela monta a mensagem
// que ele manda no chat; a decisão é gravada por publicador/aprovar.mjs (preso ao hash do conteúdo).
// Uso: node publicador/revisao.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { aprovacaoValida, hashItem, lerAprovacoes } from './aprovacao.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fila = JSON.parse(readFileSync(resolve(RAIZ, 'conteudo/fila.json'), 'utf8'));
const mat = existsSync(resolve(RAIZ, 'conteudo/materiais.json')) ? JSON.parse(readFileSync(resolve(RAIZ, 'conteudo/materiais.json'), 'utf8')).itens : [];
const aprov = lerAprovacoes(resolve(RAIZ, 'conteudo/aprovacoes.json'));
const brt = (d) => new Date(Date.parse(d) - 3 * 3600000);
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const itens = fila.itens.filter((i) => !['publicado', 'substituido'].includes(i.estado)).map((i) => {
  const b = brt(i.data);
  const capa = i.tipo === 'reel' && existsSync(resolve(RAIZ, 'revisao/capas', i.arquivos[0].replace(/\.mp4$/, '_capa.jpg'))) ? `capas/${i.arquivos[0].replace(/\.mp4$/, '_capa.jpg')}` : '';
  return { id: i.id, grupo: `${DIAS[b.getUTCDay()]}, ${String(b.getUTCDate()).padStart(2, '0')}/${String(b.getUTCMonth() + 1).padStart(2, '0')}`,
    hora: b.toISOString().slice(11, 16), tipo: i.tipo, estado: aprovacaoValida(i, aprov, resolve(RAIZ, 'midia')) ? i.estado : (i.estado === 'ajustes_solicitados' ? i.estado : 'aguardando_aprovacao'),
    nota: i.nota_ajuste || '', ficha: i.ficha || null, midia: i.arquivos.map((a) => `../midia/${a}`), capa, capa_s: i.capa_s, legenda: i.legenda, alt: i.alt || '' };
});
for (const m of mat) itens.push({ id: m.id, grupo: m.grupo, hora: '', tipo: m.tipo, estado: aprov.itens?.[m.id]?.hash === hashItem({ id: m.id, tipo: m.tipo, legenda: m.texto, arquivos: m.arquivos }, RAIZ) ? 'aprovado' : 'aguardando_aprovacao', nota: '',
  midia: (m.arquivos || []).map((a) => `../${a}`), capa: '', legenda: m.texto || '', alt: m.titulo });
// direção criativa (Markdown simples -> HTML) para ler antes de aprovar
const mdHtml = (md) => { const e = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const out = []; let tab = null, lista = null;
  const fecha = () => { if (tab) { out.push('<div class="sc"><table>' + tab.map((r, i) => '<tr>' + r.map((c) => (i ? '<td>' : '<th>') + e(c.trim()) + (i ? '</td>' : '</th>')).join('') + '</tr>').join('') + '</table></div>'); tab = null; } if (lista) { out.push('<ul>' + lista.map((x) => '<li>' + e(x) + '</li>').join('') + '</ul>'); lista = null; } };
  for (const l of md.split('\n')) { if (/^\|/.test(l)) { if (/^\|[-| ]+\|$/.test(l)) continue; (tab ||= []).push(l.replace(/^\||\|$/g, '').split('|')); continue; }
    if (/^\s*(-|\d+\.) /.test(l)) { if (tab) fecha(); (lista ||= []).push(l.replace(/^\s*(-|\d+\.) /, '')); continue; }
    fecha(); const h = l.match(/^(#{1,3}) (.*)/); if (h) out.push(`<h${h[1].length + 1}>${e(h[2])}</h${h[1].length + 1}>`); else if (l.trim()) out.push('<p>' + e(l) + '</p>'); }
  fecha(); return out.join('\n'); };
const DIR = resolve(RAIZ, 'conteudo/DIRECAO_CRIATIVA.md');
if (existsSync(DIR)) { mkdirSync(resolve(RAIZ, 'revisao'), { recursive: true }); writeFileSync(resolve(RAIZ, 'revisao/direcao.html'), `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>CoinPilot · direção criativa</title>
<style>body{margin:0;background:#0f1420;color:#eef2f8;font:16px/1.55 system-ui,Segoe UI,Roboto,sans-serif}main{max-width:900px;margin:auto;padding:20px 16px 60px}h1,h2{color:#f5c242}h2{font-size:24px}h3{font-size:19px;margin-top:26px}h4{font-size:17px}.sc{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px;margin:10px 0}td,th{border:1px solid #263049;padding:7px 9px;text-align:left;vertical-align:top}th{background:#171e2d}a{color:#f5c242}code{background:#171e2d;padding:1px 5px;border-radius:5px}</style></head><body><main><p><a href="./">← voltar para a aprovação</a></p>${mdHtml(readFileSync(DIR, 'utf8'))}</main></body></html>`); }
const gerado = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>CoinPilot · aprovação de conteúdos</title>
<style>
:root{--bg:#0f1420;--card:#171e2d;--ink:#eef2f8;--mut:#9aa6ba;--ouro:#f5c242;--ok:#3ccf8e;--aj:#ff9f43;--line:#263049}
*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,Segoe UI,Roboto,sans-serif;padding-bottom:110px}
header{padding:20px 16px 8px;max-width:1100px;margin:auto}h1{font-size:24px;margin:0 0 4px}header p{margin:0;color:var(--mut);font-size:14px}
.dia{max-width:1100px;margin:auto;padding:8px 16px}.dia h2{font-size:18px;margin:22px 0 10px;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.dia h2 button{font-size:13px;padding:6px 10px}
.grade{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,330px),1fr));gap:14px}
.c{background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden;display:flex;flex-direction:column}
.c.sim{border-color:var(--ok);box-shadow:0 0 0 2px var(--ok) inset}.c.aj{border-color:var(--aj);box-shadow:0 0 0 2px var(--aj) inset}
.top{display:flex;justify-content:space-between;gap:8px;padding:10px 12px;font-size:14px;align-items:center}.top b{font-size:16px}
.st{font-size:12px;padding:3px 8px;border-radius:99px;background:#2a3550;color:var(--mut);white-space:nowrap}.st.aprovado,.st.agendado{background:#173f2f;color:var(--ok)}.st.ajustes_solicitados{background:#4a3013;color:var(--aj)}
.m{background:#000;display:flex;overflow-x:auto;scroll-snap-type:x mandatory}.m>*{flex:0 0 100%;scroll-snap-align:start;width:100%;max-height:70vh;object-fit:contain;display:block}
.n{font-size:12px;color:var(--mut);padding:4px 12px}.leg{white-space:pre-wrap;font-size:14px;padding:6px 12px 10px;max-height:260px;overflow:auto;border-top:1px solid var(--line)}
.ficha{font-size:13px;padding:8px 12px;border-top:1px solid var(--line);color:var(--mut)}.ficha b{color:var(--ink)}.ficha summary{cursor:pointer;color:var(--ouro);font-weight:600;font-size:14px}.ficha ol{margin:6px 0 0;padding-left:20px}.capa{display:flex;gap:10px;align-items:center;padding:8px 12px;font-size:13px;color:var(--mut)}.capa img{width:54px;height:96px;object-fit:cover;border-radius:6px}
.ac{display:flex;gap:8px;padding:10px 12px;margin-top:auto;border-top:1px solid var(--line)}button{font:inherit;font-weight:600;border:0;border-radius:10px;padding:11px 14px;cursor:pointer;background:#2a3550;color:var(--ink);min-height:44px}
.b-ok{flex:1}.c.sim .b-ok{background:var(--ok);color:#06251a}.c.aj .b-aj{background:var(--aj);color:#2b1700}
textarea{width:100%;font:inherit;font-size:16px;border-radius:10px;border:1px solid var(--line);background:#0f1420;color:var(--ink);padding:8px;margin:0 12px 12px;width:calc(100% - 24px);display:none}.c.aj textarea{display:block}
.bar{position:fixed;left:0;right:0;bottom:0;background:#0b0f18ee;border-top:1px solid var(--line);padding:12px 16px;display:flex;gap:10px;align-items:center;justify-content:center;flex-wrap:wrap;backdrop-filter:blur(6px)}
.bar .g{background:var(--ouro);color:#2b2000}#msg{display:none;position:fixed;inset:0;background:#000c;padding:16px;z-index:9}#msg div{max-width:700px;margin:8vh auto;background:var(--card);border-radius:14px;padding:16px}
#msg pre{white-space:pre-wrap;background:#0f1420;padding:12px;border-radius:10px;max-height:50vh;overflow:auto;font-size:13px}
</style></head><body>
<header><h1>Aprovação de conteúdos · CoinPilot</h1><p>Gerado em ${gerado} (Brasília). Nada vai para o Buffer sem a sua aprovação, item por item. Marque e toque em <b>Gerar mensagem</b>; cole a mensagem no chat do Claude. <a style="color:#f5c242" href="direcao.html">Ler a direção criativa (séries, pilares e plano dos próximos dias)</a>. Qualquer mudança depois de aprovado (vídeo, imagem, legenda, capa ou horário) volta para "aguardando aprovação".</p></header>
<main id="lista"></main>
<div class="bar"><span id="cont"></span><button id="tudo">Aprovar todos</button><button id="limpar">Limpar</button><button class="g" id="gerar">Gerar mensagem</button></div>
<div id="msg"><div><b>Mensagem para o Claude</b><pre id="txt"></pre><button class="g" id="copiar">Copiar</button> <button id="fechar">Fechar</button></div></div>
<script>{
const D=${JSON.stringify(itens)};
const NOME={aguardando_aprovacao:'Aguardando aprovação',ajustes_solicitados:'Ajustes solicitados',aprovado:'Aprovado',agendado:'Agendado',publicado:'Publicado'};
const TIPO={reel:'Reel',post:'Imagem',carrossel:'Carrossel',story:'Story',legenda:'Correção de legenda',material:'Material de parceiro'};
let S={};try{S=JSON.parse(localStorage.getItem('cp_rev')||'{}')}catch(e){}
const salvar=()=>{try{localStorage.setItem('cp_rev',JSON.stringify(S))}catch(e){}};
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const midia=i=>i.midia.map(u=>/\\.mp4$/i.test(u)?'<video controls playsinline preload="metadata" src="'+esc(u)+'"'+(i.capa?' poster="'+esc(i.capa)+'"':'')+'></video>':/\\.pdf$/i.test(u)?'<a style="padding:20px;color:#f5c242" href="'+esc(u)+'" target="_blank" rel="noopener">Abrir PDF</a>':'<img loading="lazy" src="'+esc(u)+'" alt="">').join('');
const grupos=[...new Set(D.map(i=>i.grupo))];
document.getElementById('lista').innerHTML=grupos.map(g=>'<section class="dia"><h2>'+esc(g)+' <button data-dia="'+esc(g)+'">Aprovar o dia</button></h2><div class="grade">'+D.filter(i=>i.grupo===g).map(i=>
'<article class="c" id="'+esc(i.id)+'"><div class="top"><span><b>'+esc(i.hora||'')+'</b> '+esc(TIPO[i.tipo]||i.tipo)+'</span><span class="st '+esc(i.estado)+'">'+esc(NOME[i.estado]||i.estado)+'</span></div>'+
'<div class="m">'+midia(i)+'</div>'+(i.midia.length>1&&i.tipo==='carrossel'?'<div class="n">'+i.midia.length+' slides · arraste para o lado</div>':'')+
(i.capa?'<div class="capa"><img src="'+esc(i.capa)+'" alt="">Capa do Reel (quadro em '+String(i.capa_s).replace('.',',')+' s)</div>':'')+
(i.nota?'<div class="n">Ajuste pedido antes: '+esc(i.nota)+'</div>':'')+(i.ficha?'<details class="ficha" open><summary>Ficha</summary><div><b>Série:</b> '+esc(i.ficha.serie||'')+' · <b>Formato:</b> '+esc(i.ficha.formato||'')+(i.ficha.duracao?' · <b>Duração:</b> '+esc(i.ficha.duracao):'')+'</div><div><b>Tema:</b> '+esc(i.ficha.tema||'')+'</div><div><b>Objetivo:</b> '+esc(i.ficha.objetivo||'')+'</div><div><b>Ideia:</b> '+esc(i.ficha.ideia||i.ficha.estrutura||'')+'</div><div><b>Roteiro:</b><ol>'+(i.ficha.roteiro||[]).map(x=>'<li>'+esc(x)+'</li>').join('')+'</ol></div></details>':'')+
'<div class="leg">'+esc(i.legenda)+'</div><div class="n">'+esc(i.id)+'</div>'+
'<div class="ac"><button class="b-ok">Aprovar</button><button class="b-aj">Pedir ajuste</button></div><textarea placeholder="O que ajustar?"></textarea></article>').join('')+'</div></section>').join('');
const pintar=()=>{let a=0,j=0;for(const i of D){const c=document.getElementById(i.id),s=S[i.id];c.classList.toggle('sim',!!(s&&s.v==='sim'));c.classList.toggle('aj',!!(s&&s.v==='aj'));if(s&&s.v==='sim')a++;if(s&&s.v==='aj')j++;const t=c.querySelector('textarea');if(s&&s.v==='aj'&&document.activeElement!==t)t.value=s.n||''}
document.getElementById('cont').textContent=a+' aprovado(s) · '+j+' ajuste(s) · '+D.length+' itens'};
document.addEventListener('click',e=>{const c=e.target.closest('.c');
if(e.target.classList.contains('b-ok')){S[c.id]=S[c.id]?.v==='sim'?undefined:{v:'sim'}}
else if(e.target.classList.contains('b-aj')){S[c.id]=S[c.id]?.v==='aj'?undefined:{v:'aj',n:''}}
else if(e.target.dataset.dia){for(const i of D)if(i.grupo===e.target.dataset.dia&&S[i.id]?.v!=='aj')S[i.id]={v:'sim'}}
else if(e.target.id==='tudo'){for(const i of D)if(S[i.id]?.v!=='aj')S[i.id]={v:'sim'}}
else if(e.target.id==='limpar'){S={}}
else if(e.target.id==='gerar'){const ok=D.filter(i=>S[i.id]?.v==='sim').map(i=>i.id),aj=D.filter(i=>S[i.id]?.v==='aj');
document.getElementById('txt').textContent='APROVAÇÃO DE CONTEÚDOS COINPILOT\\nAPROVO ('+ok.length+'):\\n'+ok.join('\\n')+'\\n\\nAJUSTES ('+aj.length+'):\\n'+aj.map(i=>'- '+i.id+': '+(S[i.id].n||'(descrever)')).join('\\n');document.getElementById('msg').style.display='block';return}
else if(e.target.id==='fechar'){document.getElementById('msg').style.display='none';return}
else if(e.target.id==='copiar'){navigator.clipboard.writeText(document.getElementById('txt').textContent).then(()=>{e.target.textContent='Copiado'},()=>{e.target.textContent='Selecione e copie'});return}
else return;for(const k in S)if(!S[k])delete S[k];salvar();pintar()});
document.addEventListener('input',e=>{const c=e.target.closest('.c');if(c&&S[c.id])S[c.id].n=e.target.value;salvar()});
pintar();
}</script></body></html>`;
mkdirSync(resolve(RAIZ, 'revisao'), { recursive: true });
writeFileSync(resolve(RAIZ, 'revisao/index.html'), html);
console.log('revisao/index.html:', itens.length, 'itens');
