"""Motor de voz da Conversa: servidor local (só 127.0.0.1) com duas rotas.

POST /transcrever  corpo: PCM float32 mono 16 kHz  ->  {"texto": "..."}   (Whisper local, GPU)
POST /falar        corpo: {"texto", "voz", "velocidade"}  ->  áudio (mp3 ou wav)
GET  /saude        ->  {"pronto": bool, "dispositivo": "..."}

Uso: python -I motor.py PORTA TOKEN
Toda requisição precisa do cabeçalho X-Token, para que outra página aberta no navegador
não consiga usar o microfone transcrito nem a voz.
"""
import asyncio, glob, io, json, os, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs

_nv = Path(sys.executable).resolve().parent.parent / "Lib" / "site-packages" / "nvidia"
for d in glob.glob(str(_nv / "*" / "bin")):
    os.add_dll_directory(d)
    os.environ["PATH"] = d + os.pathsep + os.environ["PATH"]

import numpy as np

VOZ = Path.home() / ".claude" / "voz"
MODELO_WHISPER = VOZ / "whisper" / "turbo"
PORTA, TOKEN = int(sys.argv[1]), sys.argv[2]
VOCABULARIO = "Claude, Claude Code, Thalita"  # padrão; a tela manda o vocabulário do usuário

estado = {"pronto": False, "dispositivo": "carregando"}
whisper = None
kokoro = None
trava_gpu = threading.Lock()


def carregar():
    global whisper
    from faster_whisper import WhisperModel
    try:
        whisper = WhisperModel(str(MODELO_WHISPER), device="cuda", compute_type="float16")
        estado["dispositivo"] = "GPU"
    except Exception:
        whisper = WhisperModel(str(MODELO_WHISPER), device="cpu", compute_type="int8")
        estado["dispositivo"] = "CPU"
    list(whisper.transcribe(np.zeros(16000, dtype="float32"), language="pt")[0])  # aquece
    estado["pronto"] = True
    print("motor pronto", estado["dispositivo"], flush=True)


def transcrever(pcm: bytes, vocab: str = "") -> str:
    audio = np.frombuffer(pcm, dtype="float32")
    if len(audio) < 16000 * 0.3:
        return ""
    with trava_gpu:
        segs, _ = whisper.transcribe(audio, language="pt", vad_filter=True, beam_size=5,
                                     initial_prompt=vocab or VOCABULARIO)
        return " ".join(s.text.strip() for s in segs).strip()


def falar(texto: str, voz: str, vel: float):
    if voz.startswith("pt-BR-"):  # Microsoft Edge, na nuvem
        import edge_tts

        async def gerar():
            buf = io.BytesIO()
            async for parte in edge_tts.Communicate(texto, voz, rate=f"{round((vel - 1) * 100):+d}%").stream():
                if parte["type"] == "audio":
                    buf.write(parte["data"])
            return buf.getvalue()

        return asyncio.run(gerar()), "audio/mpeg"
    global kokoro  # Kokoro, local
    import soundfile as sf
    if kokoro is None:
        from kokoro_onnx import Kokoro
        kokoro = Kokoro(str(VOZ / "modelo" / "kokoro-v1.0.onnx"), str(VOZ / "modelo" / "voices-v1.0.bin"))
    amostras, sr = kokoro.create(texto, voice=voz, speed=vel, lang="pt-br")
    buf = io.BytesIO()
    sf.write(buf, amostras, sr, format="WAV")
    return buf.getvalue(), "audio/wav"


class Rotas(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "X-Token, Content-Type")

    def _responder(self, codigo, corpo: bytes, tipo="application/json"):
        self.send_response(codigo)
        self._cors()
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(corpo)))
        self.end_headers()
        self.wfile.write(corpo)

    def _json(self, codigo, obj):
        self._responder(codigo, json.dumps(obj, ensure_ascii=False).encode("utf-8"))

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def _autorizado(self):
        if self.headers.get("X-Token") != TOKEN:
            self._json(403, {"erro": "token"})
            return False
        return True

    def do_GET(self):
        if not self._autorizado():
            return
        if self.path == "/saude":
            return self._json(200, estado)
        self._json(404, {"erro": "rota"})

    def do_POST(self):
        if not self._autorizado():
            return
        corpo = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        try:
            rota, _, consulta = self.path.partition("?")
            if rota == "/transcrever":
                if not estado["pronto"]:
                    return self._json(503, {"erro": "O Whisper ainda está carregando."})
                t = time.time()
                vocab = parse_qs(consulta).get("vocab", [""])[0][:500]
                texto = transcrever(corpo, vocab)
                return self._json(200, {"texto": texto, "segundos": round(time.time() - t, 2)})
            if rota == "/falar":
                p = json.loads(corpo or b"{}")
                audio, tipo = falar(p.get("texto", ""), p.get("voz", "pt-BR-ThalitaMultilingualNeural"),
                                    float(p.get("velocidade", 1.1)))
                return self._responder(200, audio, tipo)
            self._json(404, {"erro": "rota"})
        except Exception as e:
            self._json(500, {"erro": str(e)})


if __name__ == "__main__":
    threading.Thread(target=carregar, daemon=True).start()
    ThreadingHTTPServer(("127.0.0.1", PORTA), Rotas).serve_forever()
