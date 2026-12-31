// Ponte entre a tela e o programa: só estas funções ficam visíveis para a página.
const { contextBridge, ipcRenderer } = require('electron');

const ouvir = canal => fn => { const h = (_, d) => fn(d); ipcRenderer.on(canal, h); return () => ipcRenderer.removeListener(canal, h); };

contextBridge.exposeInMainWorld('conversa', {
  lerConfig: () => ipcRenderer.invoke('config:ler'),
  gravarConfig: c => ipcRenderer.invoke('config:gravar', c),
  enviar: texto => ipcRenderer.invoke('claude:enviar', texto),
  parar: () => ipcRenderer.invoke('claude:parar'),
  novaConversa: () => ipcRenderer.invoke('conversa:nova'),
  escolherPasta: () => ipcRenderer.invoke('pasta:escolher'),
  aoTexto: ouvir('claude:texto'),
  aoMensagem: ouvir('claude:mensagem'),
  aoFerramenta: ouvir('claude:ferramenta'),
  aoFim: ouvir('claude:fim'),
  aoAtalho: ouvir('atalho'),
  aoAviso: ouvir('aviso'),
  aoMotorCaiu: ouvir('motor:caiu'),
});
