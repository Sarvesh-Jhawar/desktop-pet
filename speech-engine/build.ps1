param(
  [string]$Python = "py",
  [string]$PythonVersion = "3.12",
  [string]$PythonPath = "",
  [string]$OutputDirectory = "",
  [string]$WorkingDirectory = ""
)

$ErrorActionPreference = "Stop"
$engineDir = $PSScriptRoot
$venvPython = Join-Path $engineDir ".venv\Scripts\python.exe"
$voiceDirectory = Join-Path $engineDir "voices"
$voiceFiles = @(
  @{
    Name = "en_GB-alba-medium.onnx"
    Size = 63221984
    Sha256 = "1f9da809b6da1ef4190bb5dd6cce4f4af803274539e9cf9e0693085150bac3d7"
  },
  @{
    Name = "en_GB-alba-medium.onnx.json"
    Size = 6295
    Sha256 = "ed4b1f015a8aae5eb26d4bdeed7b712c660f5698a0dd954aa6df9c8be60b900b"
  },
  @{
    Name = "en_US-amy-medium.onnx"
    Size = 63221984
    Sha256 = "cf9ccdec59f05adee47173f6fb4d89e8b0c5f30c178748d2572fe4efd1d2724c"
    BaseUrl = "https://huggingface.co/rhasspy/piper-voices/resolve/613b6e5ad36ddca4e70e171957291483dc244d9f/en/en_US/amy/medium"
  },
  @{
    Name = "en_US-amy-medium.onnx.json"
    Size = 6289
    Sha256 = "27490c2197e3e7b566b051fc0b1dae21200e72b44c209731419effdbbe0789e5"
    BaseUrl = "https://huggingface.co/rhasspy/piper-voices/resolve/613b6e5ad36ddca4e70e171957291483dc244d9f/en/en_US/amy/medium"
  }
)
$albaVoiceBaseUrl = "https://huggingface.co/rhasspy/piper-voices/resolve/613b6e5ad36ddca4e70e171957291483dc244d9f/en/en_GB/alba/medium"
New-Item -ItemType Directory -Force -Path $voiceDirectory | Out-Null
foreach ($voiceFile in $voiceFiles) {
  $voicePath = Join-Path $voiceDirectory $voiceFile.Name
  $voiceBaseUrl = if ($voiceFile.BaseUrl) {
    $voiceFile.BaseUrl
  } else {
    $albaVoiceBaseUrl
  }
  if (-not (Test-Path $voicePath)) {
    & curl.exe --fail --location --retry 3 `
      "$voiceBaseUrl/$($voiceFile.Name)" `
      --output $voicePath
    if ($LASTEXITCODE -ne 0) {
      throw "Could not download the Piper voice asset: $($voiceFile.Name)"
    }
  }
  $actualSize = (Get-Item $voicePath).Length
  $actualHash = (Get-FileHash $voicePath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actualSize -ne $voiceFile.Size -or $actualHash -ne $voiceFile.Sha256) {
    throw "Piper voice asset failed integrity verification: $($voiceFile.Name)"
  }
}

if ($PythonPath) {
  if (-not (Test-Path $PythonPath)) {
    throw "The specified Python executable was not found: $PythonPath"
  }
  $venvPython = $PythonPath
} elseif (-not (Test-Path $venvPython)) {
  & $Python "-$PythonVersion" -m venv (Join-Path $engineDir ".venv")
  if ($LASTEXITCODE -ne 0) {
    throw "Could not create the speech-engine build environment."
  }
}

& $venvPython -m pip install -r (Join-Path $engineDir "requirements.txt")
if ($LASTEXITCODE -ne 0) {
  throw "Could not install the speech-engine build dependencies."
}

$distDir = if ($OutputDirectory) {
  $OutputDirectory
} else {
  Join-Path $engineDir "dist"
}
$workDir = if ($WorkingDirectory) {
  $WorkingDirectory
} else {
  Join-Path $engineDir ".build"
}
New-Item -ItemType Directory -Force -Path $distDir | Out-Null
New-Item -ItemType Directory -Force -Path $workDir | Out-Null

$linnetOptions = @()
$linnetAvailable = & $venvPython -c "import importlib.util; print(importlib.util.find_spec('linnet_tts') is not None)"
if ($LASTEXITCODE -ne 0) {
  throw "Could not check the optional Linnet runtime."
}
if ($linnetAvailable -eq "True") {
  $linnetOptions = @("--collect-all", "linnet_tts")
}

& $venvPython -m PyInstaller `
  --noconfirm `
  --clean `
  --onedir `
  --name milly-tts `
  --distpath $distDir `
  --workpath $workDir `
  --specpath $workDir `
  --collect-all kokoro_onnx `
  --collect-all piper `
  --collect-all num2words `
  --collect-all phonemizer `
  --collect-all espeakng_loader `
  --collect-binaries onnxruntime `
  @linnetOptions `
  (Join-Path $engineDir "engine.py")

if ($LASTEXITCODE -ne 0) {
  throw "PyInstaller could not build the standalone speech engine."
}

$builtVoiceDirectory = Join-Path $distDir "milly-tts\voices"
New-Item -ItemType Directory -Force -Path $builtVoiceDirectory | Out-Null
foreach ($voiceFile in $voiceFiles) {
  Copy-Item `
    -LiteralPath (Join-Path $voiceDirectory $voiceFile.Name) `
    -Destination $builtVoiceDirectory `
    -Force
}

Write-Output "Built $distDir\milly-tts\milly-tts.exe"
