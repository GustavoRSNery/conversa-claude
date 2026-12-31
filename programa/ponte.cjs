// Ponte entre a tela e o programa: só estas funções ficam visíveis para a página.
const { contextBridge, ipcRenderer } = require('electron');

const ouvir = canal => fn => { const h = (_, d) => fn(d); ipcRenderer.on(canal, h); return () => ipcRenderer.removeListener(canal, h); };

contextBridge.exposeInMainWorld('conversa', {
  lerConfig: () => ipcRenderer.invoke('config:ler'),
  gravarConfig: c => ipcRenderer.invoke('config:gravar', c),
  enviar: texto => ipcRenderer.invoke('claude:enviar', texto),
  parar: () => ipcRenderer.invoke('claude:parar'),
  historico: () => ipcRenderer.invoke('conversa:historico'),
  listarConversas: () => ipcRenderer.invoke('conversas:listar'),
  abrirConversa: id => ipcRenderer.invoke('conversas:abrir', id),
  renomearConversa: (id, t) => ipcRenderer.invoke('conversas:renomear', id, t),
  tirarConversa: id => ipcRenderer.invoke('conversas:tirar', id),
  aoConversasMudarem: ouvir('conversas:mudou'),
  novaConversa: () => ipcRenderer.invoke('conversa:nova'),
  escolherPasta: () => ipcRenderer.invoke('pasta:escolher'),
  aoTexto: ouvir('claude:texto'),
  aoMensagem: ouvir('claude:mensagem'),
  aoFerramenta: ouvir('claude:ferramenta'),
  aoFim: ouvir('claude:fim'),
  aoModelo: ouvir('claude:modelo'),
  aoAtalho: ouvir('atalho'),
  aoAviso: ouvir('aviso'),
  aoPermissao: ouvir('permissao'),
  aoPermissaoRespondida: ouvir('permissao:respondida'),
  aoMotorCaiu: ouvir('motor:caiu'),
});
