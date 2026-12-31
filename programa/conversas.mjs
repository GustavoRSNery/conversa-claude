// Conversas: a lista das sessões do Claude Code abertas pela Conversa e as mensagens de cada uma.
// As mensagens são lidas do registro do próprio Claude Code (~/.claude/projects/<pasta>/<sessão>.jsonl);
// a Conversa só guarda o índice (id, pasta, título, data). Tirar da lista nunca apaga o registro.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LIXO = /^<|^Base directory for this skill|^Your response above was stopped|^\[Request interrupted/;

export const arquivoDaSessao = (projeto, id) =>
  path.join(os.homedir(), '.claude', 'projects', projeto.replace(/[^A-Za-z0-9]/g, '-'), `${id}.jsonl`);

export function mensagens(projeto, id) {
  let linhas;
  try { linhas = fs.readFileSync(arquivoDaSessao(projeto, id), 'utf8').split(/\r?\n/); } catch { return []; }
  const msgs = [];
  for (const l of linhas) {
    let e; try { e = JSON.parse(l); } catch { continue; }
    const m = e.message;
    if (e.isMeta || !m || (e.type !== 'user' && e.type !== 'assistant')) continue;
    const c = m.content;
    const texto = (typeof c === 'string' ? [c] : (c || []).filter(x => x.type === 'text').map(x => x.text)).join('\n').trim();
    if (!texto || LIXO.test(texto)) continue;
    const quem = e.type === 'user' ? 'eu' : 'claude', ultima = msgs.at(-1);
    if (ultima?.quem === quem) ultima.texto += '\n\n' + texto; else msgs.push({ quem, texto, quando: e.timestamp });
  }
  return msgs;
}

export function titulo(projeto, id) {
  const primeira = mensagens(projeto, id).find(m => m.quem === 'eu');
  if (!primeira) return 'Conversa sem título';
  const t = primeira.texto.replace(/\s+/g, ' ').trim();
  return t.length > 70 ? t.slice(0, 68).trimEnd() + '...' : t;
}

export function registrar(lista, { id, projeto }) {
  const agora = new Date().toISOString(), achada = lista.find(c => c.id === id);
  if (achada) { achada.atualizado = agora; achada.projeto = projeto; return lista; }
  return [{ id, projeto, titulo: titulo(projeto, id), criado: agora, atualizado: agora }, ...lista];
}

export function listar(lista) {
  return lista
    .filter(c => fs.existsSync(arquivoDaSessao(c.projeto, c.id)))
    .sort((a, b) => (b.atualizado || '').localeCompare(a.atualizado || ''));
}
