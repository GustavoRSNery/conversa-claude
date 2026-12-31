# Prepara o motor de voz da Conversa (uma vez só).
# Cria o ambiente Python e baixa os modelos para %USERPROFILE%\.claude\voz:
#   Whisper large-v3-turbo (cerca de 1,6 GB) e Kokoro (cerca de 350 MB, voz local opcional).
# Uso: powershell -ExecutionPolicy Bypass -File motor\preparar.ps1
$ErrorActionPreference = 'Stop'
$voz = Join-Path $env:USERPROFILE '.claude\voz'
$venv = Join-Path $voz 'venv'
New-Item -ItemType Directory -Force (Join-Path $voz 'whisper\turbo'), (Join-Path $voz 'modelo') | Out-Null

if (-not (Test-Path (Join-Path $venv 'Scripts\python.exe'))) {
    Write-Host 'Criando o ambiente Python...'
    python -m venv $venv
}
& (Join-Path $venv 'Scripts\python.exe') -m pip install -q --upgrade pip
& (Join-Path $venv 'Scripts\python.exe') -m pip install -q -r (Join-Path $PSScriptRoot 'requirements.txt')

function Baixar($url, $destino) {
    if (Test-Path $destino) { Write-Host "Já existe: $destino"; return }
    Write-Host "Baixando $url"
    curl.exe -fL --retry 3 -o $destino $url
}
$hf = 'https://huggingface.co/mobiuslabsgmbh/faster-whisper-large-v3-turbo/resolve/main'
foreach ($f in 'config.json', 'preprocessor_config.json', 'tokenizer.json', 'vocabulary.json', 'model.bin') {
    Baixar "$hf/$f" (Join-Path $voz "whisper\turbo\$f")
}
$k = 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0'
foreach ($f in 'kokoro-v1.0.onnx', 'voices-v1.0.bin') { Baixar "$k/$f" (Join-Path $voz "modelo\$f") }
Write-Host 'Motor pronto.'
