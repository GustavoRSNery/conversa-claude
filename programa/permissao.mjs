// Servidor MCP mínimo (stdio) que o Claude Code chama quando precisa de permissão
// (--permission-prompt-tool mcp__conversa__aprovar). Ele repassa o pedido ao app, que
// mostra o alerta do Windows e devolve a resposta do usuário.
// Roda com o Node embutido no Electron (ELECTRON_RUN_AS_NODE=1).
import readline from 'node:readline';

const PORTA = process.env.CONVERSA_PORTA, TOKEN = process.env.CONVERSA_TOKEN;
const enviar = obj => process.stdout.write(JSON.stringify(obj) + '\n');

const FERRAMENTA = {
  name: 'aprovar',
  description: 'Pergunta ao usuário, por um alerta na tela, se a ferramenta pode ser usada.',
  inputSchema: {
    type: 'object',
    properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } },
    required: ['tool_name', 'input'],
  },
};

async function perguntar(args) {
  try {
    const r = await fetch(`http://127.0.0.1:${PORTA}/permissao`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN }, body: JSON.stringify(args),
    });
    const { permitir, motivo } = await r.json();
    return permitir
      ? { behavior: 'allow', updatedInput: args.input }
      : { behavior: 'deny', message: motivo || 'O usuário negou esta ação no alerta.' };
  } catch (e) {
    return { behavior: 'deny', message: `Não foi possível perguntar ao usuário: ${e.message}` };
  }
}

readline.createInterface({ input: process.stdin }).on('line', async linha => {
  let m; try { m = JSON.parse(linha); } catch { return; }
  if (m.id === undefined) return; // notificações não têm resposta
  if (m.method === 'initialize') {
    return enviar({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'conversa', version: '1.0.0' } } });
  }
  if (m.method === 'tools/list') return enviar({ jsonrpc: '2.0', id: m.id, result: { tools: [FERRAMENTA] } });
  if (m.method === 'tools/call' && m.params?.name === 'aprovar') {
    const resposta = await perguntar(m.params.arguments || {});
    return enviar({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify(resposta) }] } });
  }
  if (m.method === 'ping') return enviar({ jsonrpc: '2.0', id: m.id, result: {} });
  enviar({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'método desconhecido' } });
});
