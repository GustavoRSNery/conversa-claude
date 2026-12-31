# Conversa

Fale com o [Claude Code](https://docs.claude.com/en/docs/claude-code) por voz, no Windows. Você segura um botão e fala; o Whisper transcreve **no seu computador**, na placa de vídeo; o Claude responde em tempo real na tela e a resposta é lida em voz alta frase a frase.

## O que faz

- **Microfone:** segure `Espaço` ou o botão e fale; ao soltar, envia. Nos ajustes dá para trocar para "tocar para começar e parar". O atalho `F9` funciona de qualquer janela (toque para começar e para terminar).
- **Transcrição local:** Whisper large-v3-turbo via faster-whisper, na GPU (NVIDIA, CUDA 12). Cai para a CPU se não houver GPU. O áudio nunca sai do computador.
- **Vocabulário:** lista de nomes próprios e siglas que o Whisper deve reconhecer, nos ajustes.
- **Resposta em tempo real:** o texto aparece enquanto o Claude escreve, e a voz começa na primeira frase pronta, sem esperar o fim.
- **Interromper:** começar a falar cala a voz na hora; `Esc` também. O botão **Parar** encerra a resposta.
- **Vozes:**
  - Thalita, Francisca e Antonio (Microsoft Edge, **na nuvem**: o texto da resposta vai para a Microsoft para virar áudio);
  - Dora, Alex e Santa (Kokoro, **no seu computador**).
- **Sessões:** cada pergunta continua a mesma conversa do Claude Code. Dá para herdar o contexto de outra sessão pelo ID (ela não é alterada, a Conversa cria uma cópia) e escolher a pasta do projeto e o modelo.
- **Permissões (Ajustes):** no padrão, o Claude lê, grava arquivos e roda comandos (Bash e PowerShell) sem perguntar; qualquer outra coisa (e-mail, Teams, outros conectores, agentes) abre um **alerta do Windows** com Permitir, Permitir sempre nesta conversa ou Negar. O alerta usa `--permission-prompt-tool` com um servidor MCP mínimo (`programa/permissao.mjs`). Também há o modo **Automático** (modo automático do Claude Code, sem alertas) e **Só leitura**.

## Instalar

Precisa de Windows, [Node.js](https://nodejs.org) 22 ou mais novo, Python 3.11 ou mais novo e o Claude Code instalado e com login feito (`npm install -g @anthropic-ai/claude-code`).

```
npm install
powershell -ExecutionPolicy Bypass -File motor\preparar.ps1   # ambiente Python e modelos (cerca de 2 GB)
npm run programa
```

## Código

```
programa/    a janela (Electron)
  janela.mjs   abre a tela, sobe o motor de voz e roda o Claude Code (claude -p, stream-json)
  ponte.cjs    o que a tela pode chamar
  permissao.mjs  servidor MCP que leva os pedidos de permissão ao alerta do app
  conversas.mjs  lista de conversas e leitura do histórico
public/      a tela: orbe, microfone, conversa e ajustes
motor/       o motor de voz (Python), servidor só em 127.0.0.1 e protegido por token
  motor.py       /transcrever (Whisper) e /falar (Edge TTS ou Kokoro)
  preparar.ps1   instala dependências e baixa os modelos
```

Os ajustes ficam em `%APPDATA%\ConversaClaude\config.json`; os modelos, em `%USERPROFILE%\.claude\voz`.

## Licenças de terceiros

Whisper (MIT), faster-whisper (MIT), Kokoro (Apache 2.0), kokoro-onnx (MIT), edge-tts (LGPLv3), Electron (MIT).
