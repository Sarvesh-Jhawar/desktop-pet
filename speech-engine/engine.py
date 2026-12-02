from __future__ import annotations

import argparse
import asyncio
import ctypes
import hashlib
import json
import os
import re
import sys
import threading
import time
import urllib.request
import wave
from collections import deque
from collections.abc import AsyncGenerator, Callable
from datetime import date
from io import BytesIO
from pathlib import Path
from typing import Any

import numpy as np
import sounddevice as sd
from kokoro_onnx import Kokoro
from piper import PiperVoice


MODEL_FILES: dict[str, tuple[str, int, str]] = {
    "kokoro-v1.0.onnx": (
        "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/kokoro-v1.0.onnx",
        325_505_369,
        "beb0d1848dee9a49da392cc3df26958d46cfa35d321edf434f52949153f0df3a",
    ),
    "voices-v1.0.bin": (
        "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/voices-v1.0.bin",
        28_214_398,
        "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d",
    ),
}
SAMPLE_RATE = 24_000
CHANNELS = 1
MAX_TEXT_LENGTH = 4_000
SENTENCE_PREFETCH_COUNT = 3
PIPER_MODEL_NAME = "en_GB-alba-medium.onnx"
PIPER_CONFIG_NAME = f"{PIPER_MODEL_NAME}.json"
PIPER_VOICE_FILES: dict[str, tuple[str, str]] = {
    "en_GB-alba-medium": (
        "en_GB-alba-medium.onnx",
        "en_GB-alba-medium.onnx.json",
    ),
    "en_US-amy-medium": (
        "en_US-amy-medium.onnx",
        "en_US-amy-medium.onnx.json",
    ),
}
LINNET_VOICE_FILES = {
    "linnet-female": "linnet-en-f1.npy",
    "linnet-male": "linnet-en-m1.npy",
}


def normalize_speech_model(model: Any) -> str:
    if model == "piper":
        return "en_GB-alba-medium"
    if isinstance(model, str) and (
        model == "kokoro" or model in PIPER_VOICE_FILES or model in LINNET_VOICE_FILES
    ):
        return model
    raise ValueError("Unsupported speech model.")


def engine_asset_directory() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


def normalize_linnet_text(text: str) -> str:
    from num2words import num2words

    def expand_date(match: re.Match[str]) -> str:
        try:
            value = date.fromisoformat(match.group())
        except ValueError:
            return match.group()
        return f"{value.strftime('%B')} {num2words(value.day, to='ordinal')} {num2words(value.year)}"

    def expand_currency(match: re.Match[str]) -> str:
        amount = match.group(2).replace(",", "")
        whole, _, fraction = amount.partition(".")
        major, minor = ("dollar", "cent") if match.group(1) == "$" else ("pound", "penny")
        whole_number = int(whole)
        result = f"{num2words(whole_number)} {major if whole_number == 1 else major + 's'}"
        if fraction:
            cents = int(fraction.ljust(2, "0"))
            if cents:
                minor_plural = "pence" if minor == "penny" else "cents"
                result += f" and {num2words(cents)} {minor if cents == 1 else minor_plural}"
        return result

    text = re.sub(r"(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)", expand_date, text)
    text = re.sub(
        r"([$£])((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?!\d|\.\d)",
        expand_currency,
        text,
    )
    return re.sub(
        r"(?<![\w.])(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?![\w])",
        lambda match: num2words(match.group().replace(",", "")),
        text,
    )


def split_speech_text(text: str, max_sentence_length: int = 900) -> list[str]:
    """Split text into bounded sentences for sequential, incremental synthesis."""
    sentence_parts = re.findall(
        r"(?:[^.!?]|(?<=\d)\.(?=\d))+(?:[.!?]+[\"')\]]*|$)", text.strip()
    )
    chunks: list[str] = []

    for sentence in sentence_parts:
        remaining = sentence.strip()
        if not remaining:
            continue
        while len(remaining) > max_sentence_length:
            preferred_cut = remaining.rfind(" ", 0, max_sentence_length + 1)
            cut = preferred_cut if preferred_cut > max_sentence_length // 2 else max_sentence_length
            chunks.append(remaining[:cut].strip())
            remaining = remaining[cut:].strip()
        if remaining:
            chunks.append(remaining)

    return chunks or ([text.strip()] if text.strip() else [])


class ChunkPlayer:
    """A persistent PortAudio output stream fed by synthesized chunks."""

    def __init__(self, sample_rate: int = SAMPLE_RATE) -> None:
        self.sample_rate = sample_rate
        self._prebuffer_frames = int(sample_rate * 0.075)
        self._max_buffer_frames = int(sample_rate * 3)
        self._stop_fade_frames = int(sample_rate * 0.005)
        self._condition = threading.Condition()
        self._chunks: deque[np.ndarray] = deque()
        self._chunk_offset = 0
        self._buffered_frames = 0
        self._generation = 0
        self._input_done = False
        self._started = False
        self._first_audio = threading.Event()
        self._drained = threading.Event()
        self.first_audio_at: float | None = None
        self._last_sample = 0.0
        self._fade_start_sample = 0.0
        self._fade_remaining = 0
        self.underflows = 0
        self._stream = sd.OutputStream(
            samplerate=sample_rate,
            channels=CHANNELS,
            dtype="float32",
            blocksize=0,
            latency="low",
            callback=self._callback,
        )
        self._stream.start()

    def begin(self) -> int:
        with self._condition:
            self._generation += 1
            self._chunks.clear()
            self._chunk_offset = 0
            self._buffered_frames = 0
            self._input_done = False
            self._started = False
            self._first_audio.clear()
            self._drained.clear()
            self.first_audio_at = None
            self.underflows = 0
            self._condition.notify_all()
            return self._generation

    def push(self, samples: np.ndarray, generation: int) -> bool:
        audio = np.asarray(samples, dtype=np.float32).reshape(-1)
        offset = 0
        while offset < len(audio):
            with self._condition:
                while (
                    self._buffered_frames >= self._max_buffer_frames
                    and generation == self._generation
                ):
                    self._condition.wait(timeout=0.1)
                if generation != self._generation:
                    return False
                available = max(1, self._max_buffer_frames - self._buffered_frames)
                end = min(offset + available, len(audio))
                self._chunks.append(audio[offset:end])
                added = end - offset
                self._buffered_frames += added
                offset = end
                self._condition.notify_all()
        return True

    def finish(self, generation: int) -> None:
        with self._condition:
            if generation == self._generation:
                self._input_done = True
                self._condition.notify_all()

    def stop(self) -> None:
        with self._condition:
            self._fade_start_sample = self._last_sample
            self._fade_remaining = self._stop_fade_frames
            self._generation += 1
            self._chunks.clear()
            self._chunk_offset = 0
            self._buffered_frames = 0
            self._input_done = True
            self._started = False
            self._first_audio.clear()
            self._drained.set()
            self.first_audio_at = None
            self._condition.notify_all()

    def _callback(
        self,
        outdata: np.ndarray,
        frames: int,
        _time_info: Any,
        status: Any,
    ) -> None:
        outdata.fill(0)
        written = 0
        audio_written = 0
        with self._condition:
            output_underflow = bool(getattr(status, "output_underflow", False))
            if output_underflow:
                self.underflows += 1
            if self._fade_remaining:
                count = min(frames, self._fade_remaining)
                remaining = self._fade_remaining
                outdata[:count, 0] = self._fade_start_sample * np.linspace(
                    remaining / self._stop_fade_frames,
                    max(0, remaining - count) / self._stop_fade_frames,
                    count,
                    dtype=np.float32,
                )
                self._fade_remaining -= count
                written = count

            if not self._chunks:
                if self._started and not self._input_done and not output_underflow:
                    self.underflows += 1
                if self._input_done:
                    self._drained.set()
                if written:
                    self._last_sample = float(outdata[written - 1, 0])
                return

            if not self._started:
                if (
                    self._buffered_frames < self._prebuffer_frames
                    and not self._input_done
                ):
                    return
                self._started = True

            while written < frames and self._chunks:
                chunk = self._chunks[0]
                count = min(frames - written, len(chunk) - self._chunk_offset)
                outdata[written : written + count, 0] = chunk[
                    self._chunk_offset : self._chunk_offset + count
                ]
                written += count
                audio_written += count
                self._chunk_offset += count
                self._buffered_frames -= count
                if self._chunk_offset == len(chunk):
                    self._chunks.popleft()
                    self._chunk_offset = 0

            if audio_written:
                if not self._first_audio.is_set():
                    self.first_audio_at = time.perf_counter()
                self._first_audio.set()
            if written:
                self._last_sample = float(outdata[written - 1, 0])
            if not self._chunks and self._input_done:
                self._drained.set()
            self._condition.notify_all()

    def close(self) -> None:
        self.stop()
        self._stream.stop()
        self._stream.close()


class SpeechEngine:
    def __init__(
        self,
        model_dir: Path,
        model_loader: Callable[[str, str], Kokoro] = Kokoro,
        player_factory: Callable[[int], ChunkPlayer] = ChunkPlayer,
        voice_dir: Path | None = None,
        piper_loader: Callable[[str], PiperVoice] = PiperVoice.load,
        linnet_dir: Path | None = None,
    ) -> None:
        self.model_dir = model_dir
        self.voice_dir = voice_dir or engine_asset_directory() / "voices"
        self._model_loader = model_loader
        self._player_factory = player_factory
        self._piper_loader = piper_loader
        self._tts: Kokoro | None = None
        self._model_task: asyncio.Task[None] | None = None
        self._initialization_ms: int | None = None
        self._piper_voices: dict[str, PiperVoice] = {}
        self._piper_tasks: dict[str, asyncio.Task[tuple[PiperVoice, int]]] = {}
        self._piper_synthesis_lock = threading.Lock()
        self.linnet_dir = linnet_dir or engine_asset_directory() / "local"
        self._linnet_model: Any = None
        self._linnet_voices: dict[str, Any] = {}
        self._linnet_lock = threading.Lock()
        self._player: ChunkPlayer | None = None
        self._player_sample_rate: int | None = None
        self._output_lock = threading.Lock()
        self._current_task: asyncio.Task[None] | None = None

    def emit(self, status: str, **values: Any) -> None:
        event = {"status": status, **values}
        with self._output_lock:
            sys.stdout.write(json.dumps(event, separators=(",", ":")) + "\n")
            sys.stdout.flush()

    def _download_file(
        self, name: str, url: str, expected_size: int, expected_sha256: str
    ) -> None:
        destination = self.model_dir / name
        if destination.is_file() and destination.stat().st_size == expected_size:
            return

        self.model_dir.mkdir(parents=True, exist_ok=True)
        partial = destination.with_name(destination.name + ".part")
        offset = partial.stat().st_size if partial.exists() else 0
        request = urllib.request.Request(
            url,
            headers={
                "User-Agent": "Milly-Desktop-Pet/0.1",
                **({"Range": f"bytes={offset}-"} if offset else {}),
            },
        )
        self.emit("downloading", file=name, downloaded_bytes=offset)
        with urllib.request.urlopen(request, timeout=30) as response:
            content_range = response.headers.get("Content-Range", "")
            range_start = re.match(r"bytes (\d+)-\d+/(?:\d+|\*)", content_range)
            if offset and response.status == 206 and (
                range_start is None or int(range_start.group(1)) != offset
            ):
                raise IOError(
                    f"The model server resumed {name} at an unexpected byte offset."
                )
            append = (
                offset > 0
                and response.status == 206
                and range_start is not None
                and int(range_start.group(1)) == offset
            )
            if offset and not append:
                offset = 0
            mode = "ab" if append else "wb"
            received = offset
            response_length = response.headers.get("Content-Length")
            expected_size = (
                offset + int(response_length) if response_length is not None else None
            )
            total_range = re.match(r"bytes \d+-\d+/(\d+)", content_range)
            if total_range:
                expected_size = int(total_range.group(1))

            with partial.open(mode) as output:
                while block := response.read(1024 * 1024):
                    output.write(block)
                    received += len(block)
                    if received % (16 * 1024 * 1024) < len(block):
                        self.emit(
                            "downloading",
                            file=name,
                            downloaded_bytes=received,
                            total_bytes=expected_size,
                        )
                output.flush()
                os.fsync(output.fileno())

        if expected_size is not None and received != expected_size:
            raise IOError(
                f"Incomplete download for {name}: expected {expected_size} bytes, "
                f"received {received}; the partial file will be resumed next time"
            )
        if received == 0:
            raise IOError(f"Downloaded an empty model file: {name}")
        digest = hashlib.sha256()
        with partial.open("rb") as source:
            for block in iter(lambda: source.read(1024 * 1024), b""):
                digest.update(block)
        if received != expected_size or digest.hexdigest() != expected_sha256:
            partial.unlink()
            raise IOError(
                f"Integrity verification failed for {name}; the incomplete download "
                "was removed and can be retried."
            )
        os.replace(partial, destination)

    def _load_model(self) -> None:
        for name, (url, expected_size, expected_sha256) in MODEL_FILES.items():
            self._download_file(name, url, expected_size, expected_sha256)
        model_path = self.model_dir / "kokoro-v1.0.onnx"
        voices_path = self.model_dir / "voices-v1.0.bin"
        started_at = time.perf_counter()
        self._tts = self._model_loader(str(model_path), str(voices_path))
        self._initialization_ms = round((time.perf_counter() - started_at) * 1000)

    def _load_linnet(self) -> None:
        with self._linnet_lock:
            if self._linnet_model is not None:
                return
            paths = [self.linnet_dir / "linnet-en-35m.fp16.safetensors",
                     self.linnet_dir / "tokenizer.model"]
            voice_paths = {
                key: self.linnet_dir / "voices" / name
                for key, name in LINNET_VOICE_FILES.items()
            }
            if not all(path.is_file() for path in [*paths, *voice_paths.values()]):
                raise FileNotFoundError(
                    f"Linnet assets are missing from {self.linnet_dir}. "
                    "See the speech-engine README or select Kokoro or Piper."
                )
            try:
                import linnet_tts
            except ImportError as error:
                raise RuntimeError(
                    "Linnet runtime is not installed for this platform. "
                    "Select Kokoro or Piper; see the speech-engine README."
                ) from error
            model = linnet_tts.Model(str(paths[0]), str(paths[1]))
            if model.sample_rate != SAMPLE_RATE:
                raise ValueError(f"Linnet returned {model.sample_rate} Hz; expected {SAMPLE_RATE} Hz")
            voices = {key: model.load_voice(str(path)) for key, path in voice_paths.items()}
            self._linnet_voices = voices
            self._linnet_model = model

    def _synthesize_linnet(self, text: str, model: str) -> np.ndarray:
        with self._linnet_lock:
            return np.asarray(
                self._linnet_model.synthesize(
                    text, self._linnet_voices[model], temp=0.3, cfg=2.0, seed=0
                ),
                dtype=np.float32,
            )

    def synthesize_wav(self, text: str, voice_key: str = "female") -> bytes:
        model = f"linnet-{voice_key}"
        if model not in LINNET_VOICE_FILES:
            raise ValueError("Linnet voice must be 'female' or 'male'.")
        self._load_linnet()
        samples = self._synthesize_linnet(normalize_linnet_text(text), model)
        buffer = BytesIO()
        with wave.open(buffer, "wb") as output:
            output.setnchannels(1)
            output.setsampwidth(2)
            output.setframerate(SAMPLE_RATE)
            output.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
        return buffer.getvalue()

    def _load_piper_model(self, model: str) -> tuple[PiperVoice, int]:
        model_name, config_name = PIPER_VOICE_FILES[model]
        model_path = self.voice_dir / model_name
        config_path = self.voice_dir / config_name
        if not model_path.is_file() or not config_path.is_file():
            raise FileNotFoundError(
                f"The Piper voice files for {model} are missing. Rebuild the desktop "
                "app to include the model and its matching JSON config."
            )
        started_at = time.perf_counter()
        voice = self._piper_loader(str(model_path))
        initialization_ms = round((time.perf_counter() - started_at) * 1000)
        return voice, initialization_ms

    async def _ensure_piper(
        self, model: str, request_id: int | None = None, requested_at: float | None = None
    ) -> PiperVoice:
        voice = self._piper_voices.get(model)
        if voice is None:
            piper_task = self._piper_tasks.get(model)
            if piper_task is None:
                loading_event: dict[str, Any] = {"model": model}
                if request_id is not None:
                    loading_event["request_id"] = request_id
                self.emit("loading", **loading_event)
                piper_task = asyncio.create_task(
                    asyncio.to_thread(self._load_piper_model, model)
                )
                self._piper_tasks[model] = piper_task
            try:
                voice, initialization_ms = await asyncio.shield(piper_task)
            except Exception:
                if piper_task.done():
                    self._piper_tasks.pop(model, None)
                raise
            self._piper_voices[model] = voice
            self._piper_tasks.pop(model, None)
            if request_id is not None:
                ready_event: dict[str, Any] = {
                    "request_id": request_id,
                    "model": model,
                    "initialization_ms": initialization_ms,
                }
                if requested_at is not None:
                    ready_event["request_to_ready_ms"] = round(
                        (time.perf_counter() - requested_at) * 1000
                    )
                self.emit("model_ready", **ready_event)
        return voice

    async def _ensure_model(self, request_id: int, requested_at: float) -> Kokoro:
        if self._tts is None:
            if self._model_task is None:
                self.emit("loading", request_id=request_id)
                self._model_task = asyncio.create_task(
                    asyncio.to_thread(self._load_model)
                )
            model_task = self._model_task
            try:
                await asyncio.shield(model_task)
            except Exception:
                if model_task.done():
                    self._model_task = None
                raise
            if self._model_task is model_task:
                self._model_task = None
            self.emit(
                "model_ready",
                request_id=request_id,
                initialization_ms=self._initialization_ms,
                request_to_ready_ms=round(
                    (time.perf_counter() - requested_at) * 1000
                ),
            )
        assert self._tts is not None
        return self._tts

    async def _preload_model_at_startup(self) -> None:
        started_at = time.perf_counter()
        self.emit("loading")
        try:
            await asyncio.to_thread(self._load_model)
        except Exception as error:
            self.emit("model_error", message=str(error))
        else:
            self.emit(
                "model_ready",
                initialization_ms=self._initialization_ms,
                startup_to_ready_ms=round(
                    (time.perf_counter() - started_at) * 1000
                ),
            )
        finally:
            if self._model_task is not None and self._model_task.done():
                self._model_task = None

    def _get_player(self, sample_rate: int = SAMPLE_RATE) -> ChunkPlayer:
        if self._player is not None and self._player_sample_rate != sample_rate:
            self._player.close()
            self._player = None
        if self._player is None:
            self._player = self._player_factory(sample_rate)
            self._player_sample_rate = sample_rate
        return self._player

    async def _speak(
        self, request_id: int, text: str, model: str = "kokoro"
    ) -> None:
        model = normalize_speech_model(model)
        requested_at = time.perf_counter()
        request_cpu = time.process_time()
        player: ChunkPlayer | None = None
        generation: int | None = None
        first_chunk_at: float | None = None
        chunks_generated = 0
        generated_frames = 0
        first_audio_task: asyncio.Task[None] | None = None
        try:
            if model in PIPER_VOICE_FILES:
                tts = await self._ensure_piper(model, request_id, requested_at)
                sample_rate = tts.config.sample_rate
            elif model in LINNET_VOICE_FILES:
                self.emit("loading", request_id=request_id, model=model)
                await asyncio.to_thread(self._load_linnet)
                sample_rate = SAMPLE_RATE
            else:
                tts = await self._ensure_model(request_id, requested_at)
                sample_rate = SAMPLE_RATE
            player = self._get_player(sample_rate)
            generation = player.begin()

            async def report_first_audio() -> None:
                while not player._first_audio.is_set() and not player._drained.is_set():
                    await asyncio.sleep(0.005)
                if player._first_audio.is_set() and player.first_audio_at is not None:
                    self.emit(
                        "first_audio",
                        request_id=request_id,
                        first_audio_ms=round(
                            (player.first_audio_at - requested_at) * 1000
                        ),
                    )

            first_audio_task = asyncio.create_task(report_first_audio())
            generation_started = time.perf_counter()
            generation_cpu_started = time.process_time()
            self.emit("synthesizing", request_id=request_id)
            sentences = split_speech_text(
                normalize_linnet_text(text) if model in LINNET_VOICE_FILES else text
            )
            sentence_queues = [
                asyncio.Queue[tuple[np.ndarray, int] | None]()
                for _ in sentences
            ]
            producer_tasks: dict[int, asyncio.Task[None]] = {}

            async def produce_sentence(sentence_index: int) -> None:
                self.emit(
                    "sentence_synthesizing",
                    request_id=request_id,
                    sentence_index=sentence_index,
                    sentence_count=len(sentences),
                )
                queue = sentence_queues[sentence_index]
                try:
                    if model == "kokoro":
                        async for samples, chunk_sample_rate in tts.create_stream(
                            sentences[sentence_index],
                            voice="af_heart",
                            speed=1.0,
                            lang="en-us",
                        ):
                            if chunk_sample_rate != SAMPLE_RATE:
                                raise ValueError(
                                    f"Kokoro returned {chunk_sample_rate} Hz; "
                                    f"expected {SAMPLE_RATE} Hz"
                                )
                            await queue.put(
                                (
                                    np.asarray(samples, dtype=np.float32),
                                    chunk_sample_rate,
                                )
                            )
                    elif model in LINNET_VOICE_FILES:
                        samples = await asyncio.to_thread(
                            self._synthesize_linnet, sentences[sentence_index], model
                        )
                        await queue.put((samples, SAMPLE_RATE))
                    else:
                        def synthesize_sentence() -> list[Any]:
                            with self._piper_synthesis_lock:
                                return list(
                                    tts.synthesize(sentences[sentence_index])
                                )

                        for audio_chunk in await asyncio.to_thread(
                            synthesize_sentence
                        ):
                            await queue.put(
                                (
                                    np.asarray(
                                        audio_chunk.audio_float_array,
                                        dtype=np.float32,
                                    ),
                                    audio_chunk.sample_rate,
                                )
                            )
                    await queue.put(None)
                except BaseException:
                    await queue.put(None)
                    raise

            def schedule_sentence(sentence_index: int) -> None:
                if (
                    sentence_index < len(sentences)
                    and sentence_index not in producer_tasks
                ):
                    producer_tasks[sentence_index] = asyncio.create_task(
                        produce_sentence(sentence_index)
                    )

            prefetch_count = SENTENCE_PREFETCH_COUNT if model == "kokoro" else 0
            for sentence_index in range(min(prefetch_count, len(sentences))):
                schedule_sentence(sentence_index)

            try:
                for sentence_index in range(len(sentences)):
                    queue = sentence_queues[sentence_index]
                    schedule_sentence(sentence_index + prefetch_count)
                    while True:
                        produced = await queue.get()
                        if produced is None:
                            producer_task = producer_tasks.get(sentence_index)
                            if producer_task is not None:
                                await producer_task
                            break
                        samples, chunk_sample_rate = produced
                        if chunk_sample_rate != sample_rate:
                            raise ValueError(
                                f"{model.capitalize()} returned {chunk_sample_rate} Hz; "
                                f"expected {sample_rate} Hz"
                            )
                        if first_chunk_at is None:
                            first_chunk_at = time.perf_counter()
                            self.emit(
                                "first_chunk",
                                request_id=request_id,
                                first_chunk_ms=round(
                                    (first_chunk_at - requested_at) * 1000
                                ),
                            )
                        chunks_generated += 1
                        generated_frames += len(samples)
                        accepted = await asyncio.to_thread(
                            player.push, samples, generation
                        )
                        if not accepted:
                            return
            finally:
                for producer_task in producer_tasks.values():
                    if not producer_task.done():
                        producer_task.cancel()
                if producer_tasks:
                    await asyncio.gather(
                        *producer_tasks.values(),
                        return_exceptions=True,
                    )

            player.finish(generation)
            generation_completed_at = time.perf_counter()
            self.emit(
                "generation_complete",
                request_id=request_id,
                generation_ms=round((generation_completed_at - generation_started) * 1000),
                chunks_generated=chunks_generated,
                generated_audio_ms=round(generated_frames * 1000 / sample_rate),
                generation_cpu_ms=round(
                    (time.process_time() - generation_cpu_started) * 1000
                ),
            )

            while not player._drained.is_set():
                await asyncio.sleep(0.01)
            await first_audio_task
            finished_at = time.perf_counter()
            self.emit(
                "finished",
                request_id=request_id,
                request_to_playback_end_ms=round((finished_at - requested_at) * 1000),
                first_audio_to_playback_end_ms=(
                    round((finished_at - player.first_audio_at) * 1000)
                    if player.first_audio_at is not None
                    else None
                ),
                generation_complete_to_playback_end_ms=round(
                    (finished_at - generation_completed_at) * 1000
                ),
                cpu_ms=round((time.process_time() - request_cpu) * 1000),
                working_set_bytes=_working_set_bytes(),
                output_underflows=player.underflows,
            )
        except asyncio.CancelledError:
            if player is not None:
                player.stop()
            self.emit("stopped", request_id=request_id)
            raise
        except Exception as error:
            if player is not None:
                player.stop()
            self.emit("error", request_id=request_id, message=str(error))
        finally:
            if first_audio_task is not None and not first_audio_task.done():
                first_audio_task.cancel()
                try:
                    await first_audio_task
                except asyncio.CancelledError:
                    pass

    async def _cancel_current(self) -> None:
        task = self._current_task
        if task is None or task.done():
            return
        if self._player is not None:
            self._player.stop()
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass

    async def run(self) -> None:
        commands: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
        loop = asyncio.get_running_loop()

        def read_commands() -> None:
            for line in sys.stdin:
                try:
                    command = json.loads(line)
                except json.JSONDecodeError as error:
                    message = f"Invalid command JSON: {error}"
                    loop.call_soon_threadsafe(
                        lambda message=message: self.emit("error", message=message)
                    )
                    continue
                if isinstance(command, dict):
                    loop.call_soon_threadsafe(commands.put_nowait, command)
                else:
                    loop.call_soon_threadsafe(
                        lambda: self.emit(
                            "error", message="Speech commands must be JSON objects."
                        )
                    )
            loop.call_soon_threadsafe(commands.put_nowait, None)

        threading.Thread(target=read_commands, name="milly-tts-stdin", daemon=True).start()
        self.emit("ready")
        linnet_startup_task: asyncio.Task[None] | None = None
        if all(
            path.is_file()
            for path in [
                self.linnet_dir / "linnet-en-35m.fp16.safetensors",
                self.linnet_dir / "tokenizer.model",
                *(self.linnet_dir / "voices" / name for name in LINNET_VOICE_FILES.values()),
            ]
        ):
            async def preload_linnet() -> None:
                try:
                    await asyncio.to_thread(self._load_linnet)
                except Exception as error:
                    self.emit("model_error", model="linnet", message=str(error))

            linnet_startup_task = asyncio.create_task(preload_linnet())
        if all(
            (self.model_dir / name).is_file()
            and (self.model_dir / name).stat().st_size == expected_size
            for name, (_url, expected_size, _sha256) in MODEL_FILES.items()
        ):
            self._model_task = asyncio.create_task(
                self._preload_model_at_startup()
            )

        while True:
            command = await commands.get()
            if command is None or command.get("type") == "shutdown":
                await self._cancel_current()
                if self._model_task is not None:
                    try:
                        await asyncio.shield(self._model_task)
                    except Exception:
                        pass
                if self._piper_tasks:
                    await asyncio.gather(
                        *self._piper_tasks.values(), return_exceptions=True
                    )
                if linnet_startup_task is not None:
                    await linnet_startup_task
                break

            command_type = command.get("type")
            if command_type == "stats":
                self.emit(
                    "stats",
                    cpu_time_ms=round(time.process_time() * 1000),
                    working_set_bytes=_working_set_bytes(),
                    model_loaded=self._tts is not None or bool(self._piper_voices) or self._linnet_model is not None,
                    speaking=(
                        self._current_task is not None
                        and not self._current_task.done()
                    ),
                )
                continue
            if command_type == "stop":
                await self._cancel_current()
                self._current_task = None
                continue
            if command_type == "warm":
                model = command.get("model", "kokoro")
                try:
                    model = normalize_speech_model(model)
                    if model in PIPER_VOICE_FILES:
                        await self._ensure_piper(model)
                    elif model in LINNET_VOICE_FILES:
                        self.emit("loading", model=model)
                        await asyncio.to_thread(self._load_linnet)
                    elif self._tts is None:
                        if self._model_task is None:
                            self.emit("warming")
                            self._model_task = asyncio.create_task(
                                asyncio.to_thread(self._load_model)
                            )
                        model_task = self._model_task
                        try:
                            await asyncio.shield(model_task)
                        except Exception:
                            if model_task.done():
                                self._model_task = None
                            raise
                        if self._model_task is model_task:
                            self._model_task = None
                    self.emit("warm_ready", model=model)
                except Exception as error:
                    self.emit("warm_error", model=model, message=str(error))
                continue
            if command_type != "speak":
                self.emit("error", message=f"Unsupported speech command: {command_type}")
                continue

            text = command.get("text")
            request_id = command.get("request_id")
            model = command.get("model", "kokoro")
            try:
                model = normalize_speech_model(model)
            except ValueError:
                model = None
            if (
                not isinstance(request_id, int)
                or isinstance(request_id, bool)
                or not isinstance(text, str)
                or not text.strip()
                or len(text) > MAX_TEXT_LENGTH
                or model is None
            ):
                self.emit(
                    "error",
                    request_id=request_id,
                    message=(
                        f"Speech text must contain 1 to {MAX_TEXT_LENGTH} characters "
                        "and model must be 'kokoro', 'en_GB-alba-medium', or "
                        "'en_US-amy-medium', 'linnet-female', or 'linnet-male'."
                    ),
                )
                continue

            await self._cancel_current()
            self._current_task = asyncio.create_task(
                self._speak(request_id, text.strip(), model)
            )

        try:
            if self._player is not None:
                await asyncio.to_thread(self._player.close)
        finally:
            self._player = None
            try:
                self._piper_voices.clear()
                if self._tts is not None:
                    voices = getattr(self._tts, "voices", None)
                    close = getattr(voices, "close", None)
                    if callable(close):
                        close()
            finally:
                self._tts = None
                self.emit("shutdown")


def _working_set_bytes() -> int | None:
    if sys.platform == "win32":
        class ProcessMemoryCounters(ctypes.Structure):
            _fields_ = [
                ("cb", ctypes.c_ulong),
                ("PageFaultCount", ctypes.c_ulong),
                ("PeakWorkingSetSize", ctypes.c_size_t),
                ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                ("PagefileUsage", ctypes.c_size_t),
                ("PeakPagefileUsage", ctypes.c_size_t),
            ]

        counters = ProcessMemoryCounters()
        counters.cb = ctypes.sizeof(counters)
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        psapi = ctypes.WinDLL("psapi", use_last_error=True)
        get_current_process = kernel32.GetCurrentProcess
        get_current_process.argtypes = []
        get_current_process.restype = ctypes.c_void_p
        get_process_memory_info = psapi.GetProcessMemoryInfo
        get_process_memory_info.argtypes = [
            ctypes.c_void_p,
            ctypes.POINTER(ProcessMemoryCounters),
            ctypes.c_ulong,
        ]
        get_process_memory_info.restype = ctypes.c_int
        success = get_process_memory_info(
            get_current_process(), ctypes.byref(counters), counters.cb
        )
        return int(counters.WorkingSetSize) if success else None
    try:
        import resource

        return int(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024)
    except ImportError:
        return None


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-dir", required=True, type=Path)
    args = parser.parse_args()
    await SpeechEngine(args.model_dir).run()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
