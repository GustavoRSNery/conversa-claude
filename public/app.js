// A tela da Conversa: microfone, transcrição, Claude em tempo real e voz.
const $ = s => document.querySelector(s);
const q = new URLSearchParams(location.search);
const MOTOR = `http://127.0.0.1:${q.get('porta')}`, TOKEN = q.get('token');
const api = window.conversa;

let cfg = await api.lerConfig();
const ESTADOS = {
  preparando: ['Preparando', 'Carregando o Whisper na placa de vídeo...', '--azul'],
  pronto: ['Pronto', '', '--azul'],
  ouvindo: ['Ouvindo', '', '--vermelho'],
  transcrevendo: ['Transcrevendo', 'Whisper, no seu computador', '--ambar'],
  pensando: ['Pensando', 'O Claude está respondendo', '--roxo'],
  falando: ['Falando', 'Fale de novo para interromper', '--verde'],
};
let estado = 'preparando';

function mudar(novo, dica) {
  estado = novo;
  const [t, d, cor] = ESTADOS[novo];
  $('#estadoTitulo').textContent = t;
  $('#estadoDica').textContent = dica ?? (novo === 'pronto' ? dicaPronto() : d);
  document.documentElement.style.setProperty('--cor', `var(${cor})`);
  $('#microfone').classList.toggle('ativo', novo === 'ouvindo');
  $('#pararTudo').hidden = novo !== 'pensando';
  $('#calar').hidden = !(novo === 'falando' || (fila.length && novo !== 'ouvindo'));
}
const dicaPronto = () => cfg.modo === 'segurar' ? 'Segure Espaço ou o botão e fale' : 'Toque no Espaço ou no botão para começar';

function avisar(txt) {
  const a = $('#aviso'); a.textContent = txt; a.classList.add('visivel');
  clearTimeout(avisar.t); avisar.t = setTimeout(() => a.classList.remove('visivel'), 3500);
}
const motor = (rota, opts = {}) => fetch(MOTOR + rota, { ...opts, headers: { 'X-Token': TOKEN, ...(opts.headers || {}) } });

// ---------- motor pronto? ----------
(async function esperarMotor() {
  for (;;) {
    try { const s = await (await motor('/saude')).json(); if (s.pronto) { mudar('pronto'); if (s.dispositivo !== 'GPU') avisar('Whisper rodando na CPU: a transcrição fica mais lenta.'); return; } } catch { /* ainda subindo */ }
    await new Promise(r => setTimeout(r, 700));
  }
})();
api.aoMotorCaiu(() => { mudar('preparando', 'O motor de voz parou. Feche e abra o app.'); });

// ---------- microfone ----------
let ctxMic, analisadorMic, processador, fluxo, blocos = [], gravando = false;
async function prepararMic() {
  if (ctxMic) return;
  fluxo = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  ctxMic = new AudioContext({ sampleRate: 16000 });
  const fonte = ctxMic.createMediaStreamSource(fluxo);
  analisadorMic = ctxMic.createAnalyser(); analisadorMic.fftSize = 512;
  processador = ctxMic.createScriptProcessor(4096, 1, 1);
  const mudo = ctxMic.createGain(); mudo.gain.value = 0;
  processador.onaudioprocess = e => { if (gravando) blocos.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
  fonte.connect(analisadorMic); fonte.connect(processador); processador.connect(mudo); mudo.connect(ctxMic.destination);
}

async function comecar() {
  if (estado === 'preparando' || gravando) return;
  calar(); mudo = true; // o resto da resposta que ainda chega vira so texto, sem voz por cima de quem fala
  try { await prepararMic(); } catch (e) { avisar('Sem acesso ao microfone: ' + e.message); return; }
  await ctxMic.resume();
  blocos = []; gravando = true; mudar('ouvindo', cfg.modo === 'segurar' ? 'Solte para enviar' : 'Toque de novo para enviar');
}

async function terminar() {
  if (!gravando) return;
  gravando = false;
  const total = blocos.reduce((n, b) => n + b.length, 0);
  if (total < 16000 * 0.35) { mudar('pronto', 'Muito curto. Segure enquanto fala.'); return; }
  const audio = new Float32Array(total); let i = 0; for (const b of blocos) { audio.set(b, i); i += b.length; }
  mudar('transcrevendo');
  try {
    const r = await motor('/transcrever?vocab=' + encodeURIComponent(cfg.vocabulario || ''), { method: 'POST', body: audio.buffer, headers: { 'Content-Type': 'application/octet-stream' } });
    const { texto, erro } = await r.json();
    if (erro) throw new Error(erro);
    if (!texto) { mudar('pronto', 'Não entendi nada. Tente de novo.'); return; }
    if (cfg.envioAutomatico) perguntar(texto);
    else { const t = $('#texto'); t.value = (t.value ? t.value + ' ' : '') + texto; t.focus(); ajustarAltura(); mudar('pronto', 'Revise e aperte Enter para enviar'); }
  } catch (e) { mudar('pronto'); avisar('Falha na transcrição: ' + e.message); }
}
const alternar = () => (gravando ? terminar() : comecar());

const botao = $('#microfone');
botao.addEventListener('pointerdown', e => { e.preventDefault(); botao.setPointerCapture(e.pointerId); cfg.modo === 'segurar' ? comecar() : alternar(); });
botao.addEventListener('pointerup', () => { if (cfg.modo === 'segurar') terminar(); });
botao.addEventListener('pointercancel', () => { if (cfg.modo === 'segurar') terminar(); });

const digitando = () => ['TEXTAREA', 'INPUT', 'SELECT'].includes(document.activeElement?.tagName);
addEventListener('keydown', e => {
  if (e.code === 'Escape') { calar(); return; }
  if (e.code !== 'Space' || digitando() || e.repeat) { if (e.code === 'Space' && !digitando()) e.preventDefault(); return; }
  e.preventDefault(); cfg.modo === 'segurar' ? comecar() : alternar();
});
addEventListener('keyup', e => { if (e.code === 'Space' && !digitando() && cfg.modo === 'segurar') terminar(); });
api.aoAtalho(() => alternar()); // atalho global: o Windows só avisa quando aperta, então é sempre tocar para começar e parar

// ---------- Claude ----------
let mudo = false, bolha = null, bruto = '', pendente = '', emCodigo = false, ferramentas = null;

function adicionar(classe, html) {
  $('#vazio').hidden = true;
  const d = document.createElement('div'); d.className = 'msg ' + classe; d.innerHTML = html;
  $('#mensagens').append(d); rolar(); return d;
}
const rolar = () => { const m = $('#mensagens'); m.scrollTop = m.scrollHeight; };

function perguntar(texto) {
  texto = texto.trim(); if (!texto) return;
  calar();
  adicionar('eu', md(texto));
  bolha = null; bruto = ''; pendente = ''; emCodigo = false; ferramentas = null; mudo = false;
  mudar('pensando');
  api.enviar(texto);
}

api.aoMensagem(() => { if (bolha && bruto && !bruto.endsWith('\n\n')) { bruto += '\n\n'; } });
api.aoFerramenta(nome => {
  if (!ferramentas) { ferramentas = document.createElement('div'); ferramentas.className = 'ferramenta'; $('#mensagens').append(ferramentas); }
  ferramentas.textContent = `Usando: ${nome}...`; rolar();
});
api.aoTexto(pedaco => {
  if (!bolha) { bolha = adicionar('claude digitando', ''); }
  bruto += pedaco; bolha.innerHTML = md(bruto); rolar();
  if (cfg.falar && !mudo) { pendente += pedaco; separarFrases(false); }
});
function mostrarModelo(id) { // claude-opus-5-6 vira "Opus 5.6"
  const m = /^(?:claude-)?([a-z]+)(?:-(\d+)(?:-(\d{1,2})(?!\d))?)?/.exec(id || '');
  $('#modeloAtual').textContent = m ? m[1][0].toUpperCase() + m[1].slice(1) + (m[2] ? ` ${m[2]}${m[3] ? '.' + m[3] : ''}` : '') : '';
}
api.aoFim(({ erro, sessao }) => {
  ferramentas?.remove(); ferramentas = null;
  if (bolha) bolha.classList.remove('digitando');
  if (erro) { adicionar('erro', esc(String(erro))); }
  if (cfg.falar && !mudo) separarFrases(true);
  if (sessao) { cfg.sessao = sessao; $('#sessao').textContent = sessao; }
  if (estado === 'pensando') mudar(fila.length || tocando ? 'falando' : 'pronto');
});
$('#pararTudo').onclick = () => { api.parar(); calar(); bolha?.classList.remove('digitando'); mudar('pronto', 'Resposta interrompida'); };

// texto que vai para a voz: frase a frase, sem código, links nem marcação
function separarFrases(fim) {
  for (;;) {
    const m = pendente.match(/^[\s\S]*?([.!?…:;](\s|$)|\n)/);
    if (!m || (!fim && m[0].length === pendente.length && !/\n$/.test(m[0]) && !/\s$/.test(m[0]))) break;
    let frase = m[0]; pendente = pendente.slice(frase.length);
    if (/^\s*```/.test(frase)) { emCodigo = !emCodigo; continue; }
    if (emCodigo) continue;
    falarFrase(limparParaVoz(frase));
  }
  if (fim && pendente.trim() && !emCodigo) { falarFrase(limparParaVoz(pendente)); pendente = ''; }
}
const limparParaVoz = t => t.replace(/`([^`]*)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/https?:\/\/\S+/g, 'link')
  .replace(/^\s*\|?[\s:|-]+\|\s*$/gm, '').replace(/\|/g, ', ').replace(/[*_#>]+/g, '').replace(/^\s*[-+]\s+/gm, '').replace(/\s+/g, ' ').trim();

// ---------- voz ----------
const fila = []; let tocando = null, ctxVoz, analisadorVoz, geracao = 0;
const player = new Audio();
function falarFrase(frase) {
  if (!frase || !/[\p{L}\p{N}]/u.test(frase)) return;
  const g = geracao;
  const pronto = motor('/falar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texto: frase, voz: cfg.voz, velocidade: Number(cfg.velocidade) }) })
    .then(r => r.ok ? r.blob() : r.json().then(j => { throw new Error(j.erro); }));
  pronto.catch(() => {});
  fila.push({ pronto, g });
  if (!tocando) tocarProxima();
}
async function tocarProxima() {
  const item = fila.shift();
  if (!item) { tocando = null; if (estado === 'falando') mudar('pronto'); else $('#calar').hidden = true; return; }
  tocando = item;
  try {
    const blob = await item.pronto;
    if (item.g !== geracao) return;
    if (!ctxVoz) { ctxVoz = new AudioContext(); const f = ctxVoz.createMediaElementSource(player); analisadorVoz = ctxVoz.createAnalyser(); analisadorVoz.fftSize = 512; f.connect(analisadorVoz); analisadorVoz.connect(ctxVoz.destination); }
    await ctxVoz.resume();
    URL.revokeObjectURL(player.src); player.src = URL.createObjectURL(blob);
    if (estado !== 'pensando' && estado !== 'ouvindo' && estado !== 'transcrevendo') mudar('falando');
    else $('#calar').hidden = false;
    await player.play();
    await new Promise(r => { player.onended = r; player.onpause = r; });
  } catch (e) { if (item.g === geracao) avisar('Voz: ' + e.message); }
  if (item.g === geracao) tocarProxima();
}
function calar() {
  geracao++; fila.length = 0; tocando = null; player.pause(); pendente = '';
  if (estado === 'falando') mudar('pronto');
  $('#calar').hidden = true;
}
$('#calar').onclick = calar;

// ---------- digitar ----------
const caixa = $('#texto');
function ajustarAltura() { caixa.style.height = 'auto'; caixa.style.height = Math.min(caixa.scrollHeight, 160) + 'px'; }
caixa.addEventListener('input', ajustarAltura);
caixa.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#formulario').requestSubmit(); } });
$('#formulario').addEventListener('submit', e => { e.preventDefault(); const t = caixa.value; caixa.value = ''; ajustarAltura(); perguntar(t); caixa.blur(); });

// ---------- markdown simples e seguro ----------
function esc(s) { return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function inline(s) {
  return s.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
}
function md(texto) {
  const partes = esc(texto).split(/```[^\n]*\n?/);
  return partes.map((p, i) => {
    if (i % 2) return `<pre><code>${p}</code></pre>`;
    return p.split(/\n{2,}/).map(bloco => {
      const linhas = bloco.split('\n').filter(l => l.trim());
      if (!linhas.length) return '';
      if (linhas.every(l => /^\s*[-*+]\s/.test(l))) return '<ul>' + linhas.map(l => `<li>${inline(l.replace(/^\s*[-*+]\s/, ''))}</li>`).join('') + '</ul>';
      if (linhas.every(l => /^\s*\d+[.)]\s/.test(l))) return '<ol>' + linhas.map(l => `<li>${inline(l.replace(/^\s*\d+[.)]\s/, ''))}</li>`).join('') + '</ol>';
      if (/^#{1,3}\s/.test(linhas[0]) && linhas.length === 1) return `<h3>${inline(linhas[0].replace(/^#+\s/, ''))}</h3>`;
      return `<p>${linhas.map(inline).join('<br>')}</p>`;
    }).join('');
  }).join('');
}

// ---------- orbe ----------
const tela = $('#orbe'), g2 = tela.getContext('2d');
const dadosMic = new Uint8Array(256), dadosVoz = new Uint8Array(256);
let nivelSuave = 0, t0 = performance.now();
function nivel(an, buf) { if (!an) return 0; an.getByteTimeDomainData(buf); let s = 0; for (const v of buf) { const x = (v - 128) / 128; s += x * x; } return Math.min(1, Math.sqrt(s / buf.length) * 4); }
function desenhar(agora) {
  const t = (agora - t0) / 1000, W = tela.width, C = W / 2;
  const cor = getComputedStyle(document.documentElement).getPropertyValue(ESTADOS[estado][2]).trim() || '#6d8cff';
  let alvo = 0;
  if (estado === 'ouvindo') alvo = nivel(analisadorMic, dadosMic);
  else if (estado === 'falando' || (tocando && !player.paused)) alvo = nivel(analisadorVoz, dadosVoz);
  else if (estado === 'pensando' || estado === 'transcrevendo') alvo = 0.25 + 0.15 * Math.sin(t * 3);
  else alvo = 0.08 + 0.05 * Math.sin(t * 1.4);
  nivelSuave += (alvo - nivelSuave) * 0.18;
  g2.clearRect(0, 0, W, W);
  const base = W * 0.2;
  // halo
  const h = g2.createRadialGradient(C, C, base * 0.6, C, C, base * 2.4);
  h.addColorStop(0, cor + '55'); h.addColorStop(1, cor + '00');
  g2.fillStyle = h; g2.beginPath(); g2.arc(C, C, base * 2.4, 0, Math.PI * 2); g2.fill();
  // anéis ondulados
  for (let k = 0; k < 3; k++) {
    g2.beginPath();
    const r0 = base * (1.05 + k * 0.22) + nivelSuave * base * (0.9 - k * 0.2);
    for (let a = 0; a <= Math.PI * 2 + 0.01; a += Math.PI / 90) {
      const onda = Math.sin(a * (3 + k) + t * (1.6 + k * 0.7)) * (4 + nivelSuave * 22) + Math.sin(a * 7 - t * 2.3) * nivelSuave * 10;
      const r = r0 + onda, x = C + Math.cos(a) * r, y = C + Math.sin(a) * r;
      a === 0 ? g2.moveTo(x, y) : g2.lineTo(x, y);
    }
    g2.strokeStyle = cor + ['cc', '77', '33'][k]; g2.lineWidth = 3 - k * 0.8; g2.stroke();
  }
  // pontos orbitando quando pensa ou transcreve
  if (estado === 'pensando' || estado === 'transcrevendo') {
    for (let i = 0; i < 3; i++) {
      const a = t * 2.2 + i * (Math.PI * 2 / 3), r = base * 1.75;
      g2.beginPath(); g2.arc(C + Math.cos(a) * r, C + Math.sin(a) * r, 6, 0, Math.PI * 2); g2.fillStyle = cor; g2.fill();
    }
  }
  requestAnimationFrame(desenhar);
}
requestAnimationFrame(desenhar);

// ---------- ajustes ----------
const painel = $('#ajustes');
$('#abrirAjustes').onclick = () => { painel.classList.add('aberto'); painel.setAttribute('aria-hidden', 'false'); };
$('#fecharAjustes').onclick = () => { painel.classList.remove('aberto'); painel.setAttribute('aria-hidden', 'true'); };
function preencher() {
  document.querySelectorAll('input[name=modo]').forEach(r => { r.checked = r.value === cfg.modo; });
  $('#atalho').value = cfg.atalho; $('#envioAutomatico').checked = cfg.envioAutomatico; $('#falar').checked = cfg.falar;
  $('#voz').value = cfg.voz; $('#velocidade').value = cfg.velocidade; $('#velValor').textContent = String(cfg.velocidade).replace('.', ',') + '×';
  $('#projeto').value = cfg.projeto; $('#vocabulario').value = cfg.vocabulario || ''; $('#modelo').value = cfg.modelo; mostrarModelo(cfg.modelo); $('#permissoes').value = (['perguntar', 'auto', 'leitura'].includes(cfg.permissoes) ? cfg.permissoes : 'perguntar'); $('#herdar').value = cfg.herdar;
  $('#sessao').textContent = cfg.sessao || 'nova'; $('#kbdAtalho').textContent = cfg.atalho || 'nenhum';
}
async function salvar(parcial) { cfg = await api.gravarConfig(parcial); preencher(); if (estado === 'pronto') mudar('pronto'); }
document.querySelectorAll('input[name=modo]').forEach(r => r.onchange = () => salvar({ modo: r.value }));
$('#atalho').onchange = e => salvar({ atalho: e.target.value.trim() });
$('#envioAutomatico').onchange = e => salvar({ envioAutomatico: e.target.checked });
$('#falar').onchange = e => { if (!e.target.checked) calar(); salvar({ falar: e.target.checked }); };
$('#voz').onchange = e => salvar({ voz: e.target.value });
$('#velocidade').oninput = e => { $('#velValor').textContent = String(e.target.value).replace('.', ',') + '×'; };
$('#velocidade').onchange = e => salvar({ velocidade: Number(e.target.value) });
$('#projeto').onchange = e => novaConversa(e.target.value.trim()); // cada conversa pertence a uma pasta
$('#escolherPasta').onclick = async () => { const p = await api.escolherPasta(); if (p) novaConversa(p); };
$('#vocabulario').onchange = e => salvar({ vocabulario: e.target.value.trim() });
$('#permissoes').onchange = e => salvar({ permissoes: e.target.value });
$('#modelo').onchange = async e => { await salvar({ modelo: e.target.value }); mostrarModelo(e.target.value); };
api.aoModelo(mostrarModelo); // o modelo que o Claude Code confirmou ao responder
$('#herdar').onchange = e => salvar({ herdar: e.target.value.trim() });
$('#testarVoz').onclick = () => { calar(); falarFrase('Olá! É assim que eu vou ler as minhas respostas para você.'); };
api.aoAviso(avisar);
api.aoPermissao(acao => { mudar('pensando', `Aguardando sua permissão para ${acao}`); });
api.aoPermissaoRespondida(ok => { if (estado === 'pensando') mudar('pensando', ok ? 'Permitido. O Claude continua' : 'Negado. O Claude vai seguir sem isso'); });
preencher();

// ---------- lista de conversas ----------
const app = $('.app');
let conversasLista = [];
const nomePasta = p => (p || '').split(/[\\/]/).filter(Boolean).pop() || p;
function quando(iso) {
  if (!iso) return '';
  const d = new Date(iso), hoje = new Date(), ontem = new Date(hoje - 864e5);
  const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === hoje.toDateString()) return `hoje, ${hora}`;
  if (d.toDateString() === ontem.toDateString()) return `ontem, ${hora}`;
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }) + `, ${hora}`;
}
function mostrarConversa(msgs) {
  $('#mensagens').innerHTML = '';
  for (const m of msgs) adicionar(m.quem, md(m.texto));
  $('#vazio').hidden = msgs.length > 0;
  $('#pastaAtual').textContent = nomePasta(cfg.projeto);
}
function desenharLista() {
  const filtro = $('#busca').value.trim().toLowerCase();
  const grupos = new Map();
  for (const c of conversasLista) {
    if (filtro && !c.titulo.toLowerCase().includes(filtro)) continue;
    if (!grupos.has(c.projeto)) grupos.set(c.projeto, []);
    grupos.get(c.projeto).push(c);
  }
  const alvo = $('#grupos'); alvo.innerHTML = '';
  if (!grupos.size) { alvo.innerHTML = `<div class="lista-vazia">${filtro ? 'Nenhuma conversa com esse texto.' : 'As conversas aparecem aqui depois da primeira pergunta.'}</div>`; return; }
  for (const [pasta, itens] of grupos) {
    const t = document.createElement('div'); t.className = 'grupo-titulo'; t.title = pasta;
    const nome = document.createElement('span'); nome.textContent = nomePasta(pasta);
    const mais = document.createElement('button'); mais.textContent = '+'; mais.title = `Nova conversa em ${pasta}`;
    mais.onclick = () => novaConversa(pasta);
    t.append(nome, mais); alvo.append(t);
    for (const c of itens) {
      const b = document.createElement('button'); b.className = 'item' + (c.id === cfg.sessao ? ' atual' : ''); b.title = c.titulo;
      const ti = document.createElement('span'); ti.className = 't'; ti.textContent = c.titulo;
      const d = document.createElement('span'); d.className = 'd'; d.textContent = quando(c.atualizado);
      const op = document.createElement('span'); op.className = 'mais'; op.textContent = '⋯'; op.setAttribute('role', 'button'); op.tabIndex = 0;
      op.onclick = e => { e.stopPropagation(); menuDa(c, e.clientX, e.clientY); };
      b.append(ti, d, op);
      b.onclick = () => abrirConversa(c.id);
      alvo.append(b);
    }
  }
}
async function atualizarLista() { conversasLista = await api.listarConversas(); desenharLista(); }
async function abrirConversa(id) {
  if (id === cfg.sessao) return fecharListaNoCelular();
  api.parar(); calar();
  const r = await api.abrirConversa(id);
  if (!r) return avisar('Não achei essa conversa.');
  cfg = r.config; preencher(); mostrarConversa(r.mensagens); desenharLista(); mudar('pronto', 'Continuando a conversa'); fecharListaNoCelular();
}
async function novaConversa(pasta) {
  api.parar(); calar();
  cfg = await api.novaConversa();
  if (pasta && pasta !== cfg.projeto) cfg = await api.gravarConfig({ projeto: pasta });
  preencher(); mostrarConversa([]); desenharLista(); mudar('pronto', `Conversa nova em ${nomePasta(cfg.projeto)}`); fecharListaNoCelular();
}
function menuDa(c, x, y) {
  document.querySelector('.menu')?.remove();
  const m = document.createElement('div'); m.className = 'menu';
  const opcao = (txt, fn) => { const b = document.createElement('button'); b.textContent = txt; b.onclick = () => { m.remove(); fn(); }; m.append(b); };
  opcao('Renomear', () => {
    const item = [...document.querySelectorAll('.item')].find(i => i.title === c.titulo), alvo = item?.querySelector('.t');
    if (!alvo) return;
    const ent = document.createElement('input'); ent.className = 'busca'; ent.style.margin = '0'; ent.value = c.titulo;
    alvo.replaceWith(ent); ent.focus(); ent.select();
    const fim = async ok => { if (ok && ent.value.trim()) conversasLista = await api.renomearConversa(c.id, ent.value); desenharLista(); };
    ent.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') fim(true); if (e.key === 'Escape') fim(false); };
    ent.onclick = e => e.stopPropagation(); ent.onblur = () => fim(true);
  });
  opcao('Tirar da lista (o registro continua no Claude Code)', async () => {
    conversasLista = await api.tirarConversa(c.id);
    if (c.id === cfg.sessao) { cfg = await api.lerConfig(); mostrarConversa([]); }
    desenharLista();
  });
  document.body.append(m);
  m.style.left = Math.min(x, innerWidth - m.offsetWidth - 8) + 'px'; m.style.top = Math.min(y, innerHeight - m.offsetHeight - 8) + 'px';
  setTimeout(() => addEventListener('click', () => m.remove(), { once: true }));
}
const celular = () => matchMedia('(max-width: 760px)').matches;
function fecharListaNoCelular() { if (celular()) app.classList.add('sem-lista'); }
function lembrarLista() { try { localStorage.setItem('listaRecolhida', app.classList.contains('sem-lista') ? '1' : '0'); } catch { /* sem memória */ } }
$('#recolherLista').onclick = () => { app.classList.add('sem-lista'); lembrarLista(); };
$('#mostrarLista').onclick = () => { app.classList.remove('sem-lista'); lembrarLista(); };
try { if (celular() || localStorage.getItem('listaRecolhida') === '1') app.classList.add('sem-lista'); } catch { /* sem memória */ }
$('#novaAqui').onclick = () => novaConversa(cfg.projeto);
$('#novaEmPasta').onclick = async () => { const p = await api.escolherPasta(); if (p) novaConversa(p); };
$('#busca').oninput = desenharLista;
api.aoConversasMudarem(atualizarLista);

mostrarConversa(await api.historico()); // continua de onde parou
atualizarLista();
