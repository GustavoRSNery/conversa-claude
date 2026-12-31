// Conversa: janela própria (Electron), com o motor de voz (Python) e o Claude Code rodando por dentro.
import { app, BrowserWindow, Menu, globalShortcut, ipcMain, nativeTheme, session, shell, dialog } from 'electron';
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import * as conversas from './conversas.mjs';

app.setPath('userData', path.join(app.getPath('appData'), 'ConversaClaude'));
app.setAppUserModelId('conversa.claude');
nativeTheme.themeSource = 'dark';
Menu.setApplicationMenu(null);

const AQUI = import.meta.dirname;
const RAIZ = app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked') : path.join(AQUI, '..');
const PY = path.join(os.homedir(), '.claude', 'voz', 'venv', 'Scripts', 'python.exe');
const CFG = path.join(app.getPath('userData'), 'config.json');
const PADRAO = {
  modo: 'segurar', atalho: 'F9', voz: 'pt-BR-ThalitaMultilingualNeural', velocidade: 1.1, falar: true,
  projeto: os.homedir(), modelo: '', vocabulario: 'Claude, Claude Code', sessao: '', herdar: '', envioAutomatico: true, conversas: [], permissoes: 'completo',
};
const PROMPT_VOZ = [
  'Esta conversa acontece por VOZ: o usuário fala (transcrito pelo Whisper, pode ter erros de reconhecimento) e a sua resposta é lida em voz alta.',
  'Responda em português do Brasil, de forma direta e falada: frases curtas, sem tabelas, sem blocos de código e sem listas longas, a menos que peçam.',
  'Nunca use travessão nem meia-risca; use hífen. Se a transcrição parecer estranha, interprete pelo contexto ou pergunte.',
].join(' ');
const PROMPT_COMPLETO = 'Você tem as mesmas ferramentas e conectores do terminal. Não há janela de aprovação neste app: o que o modo automático barrar, explique em voz e peça confirmação falada; a confirmação falada do usuário vale como confirmação no chat.';
const PROMPT_LEITURA = 'Neste modo você só pode ler arquivos e pesquisar na web. Se pedirem para criar, editar, rodar comandos ou enviar algo, diga que é preciso mudar Ajustes > Permissões para Completo.';

const FERRAMENTAS = ['Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch'];
let janela = null, motor = null, claude = null, porta = 0;
const token = randomBytes(24).toString('hex');

const ler = () => { try { return { ...PADRAO, ...JSON.parse(fs.readFileSync(CFG, 'utf8')) }; } catch { return { ...PADRAO }; } };
const gravar = c => fs.writeFileSync(CFG, JSON.stringify(c, null, 2));
const livre = p => new Promise(ok => { const s = net.createServer().once('error', () => ok(false)).once('listening', () => s.close(() => ok(true))).listen(p, '127.0.0.1'); });
const enviar = (canal, dado) => janela?.webContents.send(canal, dado);

function claudeExe() {
  const npm = path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
  if (fs.existsSync(npm)) return npm;
  try { return execFileSync('where', ['claude.exe'], { encoding: 'utf8' }).split(/\r?\n/)[0].trim(); } catch { return 'claude'; }
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (janela) { if (janela.isMinimized()) janela.restore(); janela.show(); janela.focus(); } });
  app.whenReady().then(iniciar).catch(e => { dialog.showErrorBox('Conversa', `Não foi possível abrir.\n\n${e.message}`); app.exit(1); });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => { globalShortcut.unregisterAll(); claude?.kill(); motor?.kill(); });
}

async function iniciar() {
  if (!fs.existsSync(PY)) throw new Error(`Motor de voz não encontrado em ${PY}.`);
  porta = 4790; while (!await livre(porta)) porta++;
  motor = spawn(PY, ['-I', path.join(RAIZ, 'motor', 'motor.py'), String(porta), token], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  motor.stderr.on('data', d => console.error('[motor]', d.toString()));
  motor.on('exit', c => enviar('motor:caiu', c));

  session.defaultSession.setPermissionRequestHandler((_, tipo, ok) => ok(['media', 'clipboard-sanitized-write'].includes(tipo)));
  session.defaultSession.setPermissionCheckHandler((_, tipo) => ['media'].includes(tipo));

  ipcMain.handle('config:ler', () => ler());
  ipcMain.handle('config:gravar', (_, c) => { const nova = { ...ler(), ...c }; gravar(nova); registrarAtalho(nova.atalho); return nova; });
  ipcMain.handle('claude:enviar', (_, texto) => perguntar(texto));
  ipcMain.handle('claude:parar', () => { claude?.kill(); claude = null; });
  ipcMain.handle('conversa:nova', () => { const c = { ...ler(), sessao: '' }; gravar(c); return c; });
  ipcMain.handle('conversa:historico', () => { const c = ler(); return c.sessao ? conversas.mensagens(c.projeto, c.sessao) : []; });
  ipcMain.handle('conversas:listar', () => conversas.listar(ler().conversas));
  ipcMain.handle('conversas:abrir', (_, id) => {
    claude?.kill(); claude = null;
    const c = ler(), item = c.conversas.find(x => x.id === id);
    if (!item) return null;
    const nova = { ...c, sessao: id, projeto: item.projeto }; gravar(nova);
    return { config: nova, mensagens: conversas.mensagens(item.projeto, id) };
  });
  ipcMain.handle('conversas:renomear', (_, id, titulo) => { const c = ler(); const x = c.conversas.find(i => i.id === id); if (x && titulo.trim()) x.titulo = titulo.trim().slice(0, 120); gravar(c); return conversas.listar(c.conversas); });
  ipcMain.handle('conversas:tirar', (_, id) => { const c = ler(); c.conversas = c.conversas.filter(i => i.id !== id); if (c.sessao === id) c.sessao = ''; gravar(c); return conversas.listar(c.conversas); });
  ipcMain.handle('pasta:escolher', async () => (await dialog.showOpenDialog(janela, { properties: ['openDirectory'] })).filePaths[0] || '');

  const inicial = ler();
  if (inicial.sessao && !inicial.conversas.some(x => x.id === inicial.sessao)) gravar({ ...inicial, conversas: conversas.registrar(inicial.conversas, { id: inicial.sessao, projeto: inicial.projeto }) });
  abrir();
  registrarAtalho(ler().atalho);
}

function registrarAtalho(tecla) {
  globalShortcut.unregisterAll();
  try { if (tecla) globalShortcut.register(tecla, () => enviar('atalho', null)); } catch { enviar('aviso', `Atalho "${tecla}" inválido.`); }
}

function abrir() {
  const j = janela = new BrowserWindow({
    width: 1080, height: 760, minWidth: 420, minHeight: 560, title: 'Conversa', backgroundColor: '#0f1115', show: false,
    webPreferences: { preload: path.join(AQUI, 'ponte.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  j.once('ready-to-show', () => j.show());
  j.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  j.webContents.on('will-navigate', e => e.preventDefault());
  j.webContents.on('before-input-event', (e, k) => { if (k.type === 'keyDown' && k.key === 'F12') j.webContents.toggleDevTools(); });
  j.loadFile(path.join(RAIZ, 'public', 'index.html'), { query: { porta: String(porta), token } });
  if (process.env.CONVERSA_CAPTURA) j.webContents.once('did-finish-load', () => setTimeout(async () => { // só para conferência visual
    fs.writeFileSync(process.env.CONVERSA_CAPTURA, (await j.webContents.capturePage()).toPNG());
  }, Number(process.env.CONVERSA_CAPTURA_MS) || 12000));
}

// Uma pergunta = um processo do Claude Code em modo não interativo, continuando a mesma sessão.
function perguntar(texto) {
  claude?.kill();
  const c = ler();
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--append-system-prompt', PROMPT_VOZ + ' ' + (c.permissoes === 'leitura' ? PROMPT_LEITURA : PROMPT_COMPLETO)];
  // modo -p não tem como mostrar pedido de permissão na tela
  if (c.permissoes === 'leitura') args.push('--tools', ...FERRAMENTAS, '--allowedTools', ...FERRAMENTAS,
    '--strict-mcp-config', '--settings', JSON.stringify({ disableClaudeAiConnectors: true }));
  else args.push('--permission-mode', 'auto'); // completo: o mesmo modo automático do terminal, com todos os conectores
  if (c.sessao) args.push('--resume', c.sessao);
  else if (c.herdar) args.push('--resume', c.herdar, '--fork-session'); // herda o contexto de outra conversa sem mexer nela
  if (c.modelo) args.push('--model', c.modelo);
  const cwd = fs.existsSync(c.projeto) ? c.projeto : os.homedir();
  const p = claude = spawn(claudeExe(), args, { cwd, windowsHide: true, env: { ...process.env, CONVERSA_CLAUDE: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
  p.stdin.end(texto, 'utf8'); // a pergunta vai pela entrada padrão: sem problema de aspas nem de tamanho
  let resto = '', erro = '';
  p.stdout.on('data', d => {
    resto += d.toString('utf8');
    const linhas = resto.split('\n'); resto = linhas.pop();
    for (const l of linhas) {
      let e; try { e = JSON.parse(l); } catch { continue; }
      if (e.type === 'stream_event' && e.event?.type === 'content_block_delta' && e.event.delta?.type === 'text_delta') enviar('claude:texto', e.event.delta.text);
      else if (e.type === 'stream_event' && e.event?.type === 'content_block_start' && e.event.content_block?.type === 'tool_use') enviar('claude:ferramenta', e.event.content_block.name);
      else if (e.type === 'stream_event' && e.event?.type === 'message_start') enviar('claude:mensagem', null);
      else if (e.type === 'result') {
        if (e.session_id) { const atual = ler(); gravar({ ...atual, sessao: e.session_id, conversas: conversas.registrar(atual.conversas, { id: e.session_id, projeto: cwd }) }); enviar('conversas:mudou', null); }
        enviar('claude:fim', { erro: e.is_error ? (e.result || 'erro') : null, sessao: e.session_id, custo: e.total_cost_usd });
      }
    }
  });
  p.stderr.on('data', d => { erro += d.toString('utf8'); });
  p.on('exit', code => { if (claude === p) claude = null; if (code && code !== 0 && erro) enviar('claude:fim', { erro: erro.slice(-600) }); });
  p.on('error', e => enviar('claude:fim', { erro: e.message }));
  return true;
}

