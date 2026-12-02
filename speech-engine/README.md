# Local Kokoro speech engine

The engine supports Kokoro and two Piper speech models. Kokoro uses
`kokoro-onnx`'s `Kokoro.create_stream()` async generator; Piper uses the
selected `en_GB-alba-medium` or `en_US-amy-medium` voice. Each selected voice
is loaded once and kept warm between requests. All models play mono float32 audio through a
persistent PortAudio output stream at the sample rate declared by the selected
model. Each loaded model is reused between requests. Commands use
newline-delimited JSON over the child process's standard input; status and
timing events use standard output. Angular invokes the explicit speech commands
through the desktop bridge.

The engine reports generation time, generated audio duration, first PCM
submission to the output callback, playback completion, aggregate process CPU
time, working-set memory, and output underflows. First PCM submission is a
software-side latency measurement; actual speaker latency also depends on the
Windows audio stack and output device.

## Development

The Tauri debug build uses `test-pet-audio/.venv/Scripts/python.exe` and
reuses the model and voices already in `test-pet-audio/`. Install
`speech-engine/requirements.txt` into that virtual environment first if the
audio backend is missing.

If the model files are not present, the engine downloads the official
`kokoro-v1.0.onnx` and `voices-v1.0.bin` release assets into the application
data model directory. Downloads use HTTPS, retain `.part` files for resuming,
verify official GitHub release sizes and SHA-256 digests, and reuse completed
files.

## Windows distribution

Run `./speech-engine/build.ps1` before building a Tauri installer. Pass
`-PythonPath` to reuse an existing Python 3.12 build environment, or
`-OutputDirectory` / `-WorkingDirectory` to place the large build outputs on a
different volume. It produces an onedir `milly-tts.exe`, its self-contained
Python/runtime dependencies, and both Piper voice model/config pairs under
`speech-engine/dist/milly-tts/`; Tauri bundles these resources. Kokoro model
files are downloaded on first use. End users do not need Python installed.

The engine uses `kokoro-onnx` (MIT), Kokoro model weights (Apache-2.0), and
`piper-tts` (GPL-3.0-or-later). Comply with the Piper runtime license when
redistributing the bundled application.
Kokoro's voice data file is downloaded with its model rather than redistributed
in the installer; review the upstream asset terms before redistributing it.

## Piper voices

The Settings page lets users choose between the existing Kokoro voice,
Piper's `en_GB-alba-medium` (Alba, UK English), and `en_US-amy-medium`
(Amy, US English). Existing saved `piper` preferences continue to select Alba.
The Windows build script downloads both ONNX models and their matching JSON
configs from the pinned
[`rhasspy/piper-voices`](https://huggingface.co/rhasspy/piper-voices) revision,
verifies their SHA-256 hashes, and includes them beside the bundled speech
executable. The selected Piper voice is loaded on warm-up, then reused. Alba's
model card states CC BY 4.0; see the upstream
[Alba model card](https://huggingface.co/rhasspy/piper-voices/blob/613b6e5ad36ddca4e70e171957291483dc244d9f/en/en_GB/alba/medium/MODEL_CARD)
for attribution and dataset details. The Amy model card refers to the Mimic 3
voice dataset license; review its terms before redistributing Amy's model:
[Amy model card](https://huggingface.co/rhasspy/piper-voices/blob/613b6e5ad36ddca4e70e171957291483dc244d9f/en/en_US/amy/medium/MODEL_CARD).

## Optional Linnet voices

Settings also offers Linnet Female and Male. Linnet is optional: selecting it
requires the native `linnet-tts` Python package and the official
[weights-v1 assets](https://github.com/VoxRT/LinnetTTS/releases/tag/weights-v1).
Place `linnet-en-35m.fp16.safetensors` and `tokenizer.model` in
`speech-engine/local/`, and the two `.npy` files in its `voices/` subdirectory.
These assets are ignored by Git and are not included in the standard build.
The model and both voices are loaded once when the assets are available at
startup, or when either voice is first selected. Input is normalized for
numbers, ISO dates, dollars and pounds before sentence-by-sentence synthesis.

PyPI's Linnet 0.2.0 has no Windows wheel or source distribution. A Windows
development environment therefore needs a separately built and verified native
runtime; `pip install linnet-tts` alone will not currently work. If it or the
assets are missing, the settings page reports the error; choose Kokoro or Piper
instead. To experiment with a standalone build using a working native runtime,
install it in the build Python environment before running `build.ps1`, and
place the assets in `local/` beside the resulting executable.
Test this configuration on the target machine before distributing it.
Linnet's assets use the non-open-source
[Linnet Weights License](https://github.com/VoxRT/LinnetTTS/blob/main/WEIGHTS_LICENSE.md);
review its restrictions and notice requirements before distributing them.
