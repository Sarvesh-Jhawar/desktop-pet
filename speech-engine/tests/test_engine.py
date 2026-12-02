from __future__ import annotations

import asyncio
import json
import sys
import tempfile
import time
import unittest
import wave
from contextlib import redirect_stdout
from io import BytesIO, StringIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import engine


class FakeOutputStream:
    def __init__(self, **options: object) -> None:
        self.options = options
        self.callback = options["callback"]

    def start(self) -> None:
        pass

    def stop(self) -> None:
        pass

    def close(self) -> None:
        pass

    def render(self, frames: int) -> np.ndarray:
        output = np.empty((frames, 1), dtype=np.float32)
        self.callback(output, frames, None, None)
        return output


class FakePlayer:
    def __init__(self) -> None:
        self._first_audio = asyncio.Event()
        self._drained = asyncio.Event()
        self.first_audio_at: float | None = None
        self.chunks: list[np.ndarray] = []
        self.underflows = 0
        self.generation = 0
        self.stopped = False

    def begin(self) -> int:
        self.generation += 1
        self.chunks.clear()
        self._first_audio.clear()
        self._drained.clear()
        self.stopped = False
        self.first_audio_at = None
        return self.generation

    def push(self, samples: np.ndarray, generation: int) -> bool:
        if generation != self.generation:
            return False
        self.chunks.append(samples)
        self.first_audio_at = time.perf_counter()
        self._first_audio.set()
        return True

    def finish(self, generation: int) -> None:
        if generation == self.generation:
            self._drained.set()

    def stop(self) -> None:
        self.generation += 1
        self.stopped = True
        self._drained.set()

    def close(self) -> None:
        self.stop()


class FakeTTS:
    def __init__(self, sample_rate: int = engine.SAMPLE_RATE) -> None:
        self.sample_rate = sample_rate
        self.voices = None
        self.calls = 0

    async def create_stream(self, *_args: object, **_kwargs: object):
        self.calls += 1
        yield np.ones(512, dtype=np.float32), self.sample_rate
        yield np.zeros(256, dtype=np.float32), self.sample_rate


class FakePiperVoice:
    def __init__(self) -> None:
        self.config = SimpleNamespace(sample_rate=22_050)
        self.calls: list[str] = []

    def synthesize(self, text: str):
        self.calls.append(text)
        yield SimpleNamespace(
            sample_rate=self.config.sample_rate,
            audio_float_array=np.ones(512, dtype=np.float32),
        )


class SpeechEngineTests(unittest.TestCase):
    def test_linnet_loads_both_voices_once_and_generates_24khz_wav(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            local = Path(directory)
            (local / "voices").mkdir()
            for name in ("linnet-en-35m.fp16.safetensors", "tokenizer.model"):
                (local / name).write_bytes(b"test")
            for name in engine.LINNET_VOICE_FILES.values():
                (local / "voices" / name).write_bytes(b"test")
            calls: list[tuple[str, object]] = []

            class Model:
                sample_rate = 24_000

                def __init__(self, _model: str, _tokenizer: str) -> None:
                    calls.append(("model", None))

                def load_voice(self, path: str) -> str:
                    calls.append(("load_voice", Path(path).name))
                    return Path(path).name

                def synthesize(self, text: str, voice: str, **_options: object) -> np.ndarray:
                    calls.append((text, voice))
                    return np.zeros(240, dtype=np.float32)

            instance = engine.SpeechEngine(local, linnet_dir=local)
            with patch.dict(sys.modules, {"linnet_tts": SimpleNamespace(Model=Model)}):
                with patch.object(engine.sys, "stdin", StringIO('{"type":"shutdown"}\n')), redirect_stdout(StringIO()):
                    asyncio.run(instance.run())
                for voice in ("female", "male"):
                    audio = instance.synthesize_wav("Hello.", voice)
                    with wave.open(BytesIO(audio)) as wav:
                        self.assertEqual((wav.getframerate(), wav.getnchannels()), (24_000, 1))
                        self.assertEqual(wav.getnframes(), 240)
            self.assertEqual(sum(name == "model" for name, _ in calls), 1)
            self.assertEqual(sum(name == "load_voice" for name, _ in calls), 2)
            self.assertIn(("Hello.", "linnet-en-f1.npy"), calls)
            self.assertIn(("Hello.", "linnet-en-m1.npy"), calls)

    def test_linnet_normalizes_numbers_dates_and_currency(self) -> None:
        self.assertEqual(
            engine.normalize_linnet_text("On 2026-09-20, pay $12.50 for 3 items."),
            "On September twentieth two thousand and twenty-six, pay twelve dollars and fifty cents for three items.",
        )
        self.assertEqual(
            engine.normalize_linnet_text("Pay $2.50. Bring 3, please."),
            "Pay two dollars and fifty cents. Bring three, please.",
        )

    def test_linnet_speaks_story_sentences_using_selected_voice(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            local = Path(directory)
            player = FakePlayer()
            instance = engine.SpeechEngine(
                local, linnet_dir=local, player_factory=lambda _rate: player
            )
            calls: list[tuple[str, str]] = []
            with patch.object(instance, "_load_linnet"), patch.object(
                instance, "_synthesize_linnet",
                side_effect=lambda text, voice: (
                    calls.append((text, voice)) or np.zeros(240, dtype=np.float32)
                ),
            ), redirect_stdout(StringIO()):
                asyncio.run(instance._speak(1, "Paid $2.50. Then 3 items.", "linnet-male"))
            self.assertEqual(calls, [
                ("Paid two dollars and fifty cents.", "linnet-male"),
                ("Then three items.", "linnet-male"),
            ])

    def test_linnet_missing_assets_reports_error_without_changing_other_models(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            instance = engine.SpeechEngine(Path(directory), linnet_dir=Path(directory))
            output = StringIO()
            with redirect_stdout(output):
                asyncio.run(instance._speak(1, "Hello", "linnet-female"))
            event = json.loads(output.getvalue().splitlines()[-1])
            self.assertEqual(event["status"], "error")
            self.assertIn("Linnet assets are missing", event["message"])

    def test_linnet_missing_runtime_is_reported(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            local = Path(directory)
            (local / "voices").mkdir()
            for path in [
                local / "linnet-en-35m.fp16.safetensors",
                local / "tokenizer.model",
                *(local / "voices" / name for name in engine.LINNET_VOICE_FILES.values()),
            ]:
                path.write_bytes(b"test")
            instance = engine.SpeechEngine(local, linnet_dir=local)
            output = StringIO()
            with patch.dict(sys.modules, {"linnet_tts": None}), redirect_stdout(output):
                asyncio.run(instance._speak(1, "Hello", "linnet-female"))
            self.assertIn("Linnet runtime is not installed", output.getvalue())

    def test_startup_preloads_an_existing_model_before_speak_commands(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            model_dir = Path(temporary_directory)
            startup_model_files = {
                "model.onnx": ("https://example.test/model", 1, "unused"),
                "voices.bin": ("https://example.test/voices", 1, "unused"),
            }
            for name in startup_model_files:
                (model_dir / name).write_bytes(b"x")

            loaded = 0
            fake_tts = FakeTTS()

            def load_model(_model: str, _voices: str) -> FakeTTS:
                nonlocal loaded
                loaded += 1
                return fake_tts

            engine_instance = engine.SpeechEngine(
                model_dir,
                model_loader=load_model,
                piper_loader=lambda _model: FakePiperVoice(),
                linnet_dir=model_dir,
            )
            input_stream = StringIO('{"type":"shutdown"}\n')
            output = StringIO()
            with patch.dict(engine.MODEL_FILES, startup_model_files, clear=True), patch.object(
                engine_instance, "_download_file"
            ), patch.object(engine.sys, "stdin", input_stream), redirect_stdout(output):
                asyncio.run(engine_instance.run())

            events = [json.loads(line) for line in output.getvalue().splitlines()]
            self.assertGreaterEqual(
                sum(event["status"] == "model_ready" for event in events),
                1,
            )
            self.assertEqual(loaded, 1)
            self.assertIs(engine_instance._tts, None)

    def test_warms_only_the_selected_piper_voice_and_reuses_it(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            model_dir = Path(temporary_directory) / "models"
            voice_dir = Path(temporary_directory) / "voices"
            voice_dir.mkdir()
            model_name, config_name = engine.PIPER_VOICE_FILES["en_US-amy-medium"]
            (voice_dir / model_name).write_bytes(b"model")
            (voice_dir / config_name).write_text("{}", encoding="utf-8")
            loaded_paths: list[str] = []
            engine_instance = engine.SpeechEngine(
                model_dir,
                voice_dir=voice_dir,
                linnet_dir=model_dir,
                piper_loader=lambda model_path: (
                    loaded_paths.append(model_path) or FakePiperVoice()
                ),
            )
            input_stream = StringIO(
                '{"type":"warm","model":"en_US-amy-medium"}\n'
                '{"type":"warm","model":"en_US-amy-medium"}\n'
                '{"type":"shutdown"}\n'
            )
            output = StringIO()
            with patch.object(engine.sys, "stdin", input_stream), redirect_stdout(output):
                asyncio.run(engine_instance.run())

            events = list(map(json.loads, output.getvalue().splitlines()))
            self.assertEqual(loaded_paths, [str(voice_dir / model_name)])
            self.assertEqual(
                [event["status"] for event in events],
                ["ready", "loading", "warm_ready", "warm_ready", "shutdown"],
            )
            self.assertNotIn("request_id", events[1])

    def test_splits_stories_at_individual_sentences(self) -> None:
        text = "The first event happened. The second event followed! What came next?"

        self.assertEqual(
            engine.split_speech_text(text),
            [
                "The first event happened.",
                "The second event followed!",
                "What came next?",
            ],
        )
        self.assertEqual(
            engine.split_speech_text("Paid $2.50. Then left."),
            ["Paid $2.50.", "Then left."],
        )

    def test_output_stream_uses_mono_24khz_float_and_preserves_chunk_order(self) -> None:
        with patch.object(
            engine.sd,
            "OutputStream",
            side_effect=lambda **options: FakeOutputStream(**options),
        ):
            player = engine.ChunkPlayer()
            stream = player._stream
            generation = player.begin()
            samples = np.linspace(-0.5, 0.5, 2_000, dtype=np.float32)
            self.assertTrue(player.push(samples, generation))

            first = stream.render(512)
            second = stream.render(512)

            self.assertEqual(stream.options["samplerate"], 24_000)
            self.assertEqual(stream.options["channels"], 1)
            self.assertEqual(stream.options["dtype"], "float32")
            np.testing.assert_array_equal(first[:, 0], samples[:512])
            np.testing.assert_array_equal(second[:, 0], samples[512:1024])
            self.assertTrue(player._first_audio.is_set())
            player.close()

    def test_stopping_invalidates_queued_samples(self) -> None:
        with patch.object(
            engine.sd,
            "OutputStream",
            side_effect=lambda **options: FakeOutputStream(**options),
        ):
            player = engine.ChunkPlayer()
            stream = player._stream
            generation = player.begin()
            player.push(np.ones(2_000, dtype=np.float32), generation)
            player.stop()

            self.assertFalse(player.push(np.ones(10, dtype=np.float32), generation))
            self.assertEqual(stream.render(128).tolist(), [[0.0]] * 128)
            player.close()

    def test_interrupted_model_download_resumes_and_promotes_completed_file(self) -> None:
        class Response(BytesIO):
            status = 206
            headers = {
                "Content-Length": "3",
                "Content-Range": "bytes 3-5/6",
            }

        with tempfile.TemporaryDirectory() as temporary_directory:
            model_dir = Path(temporary_directory)
            partial = model_dir / "kokoro-v1.0.onnx.part"
            partial.write_bytes(b"abc")
            engine_instance = engine.SpeechEngine(model_dir)

            def open_url(request: object, timeout: int) -> Response:
                self.assertEqual(request.get_header("Range"), "bytes=3-")
                self.assertEqual(timeout, 30)
                return Response(b"def")

            with patch.object(engine.urllib.request, "urlopen", side_effect=open_url):
                engine_instance._download_file(
                    "kokoro-v1.0.onnx",
                    "https://example.test/model",
                    6,
                    engine.hashlib.sha256(b"abcdef").hexdigest(),
                )

            self.assertEqual(
                (model_dir / "kokoro-v1.0.onnx").read_bytes(), b"abcdef"
            )
            self.assertFalse(partial.exists())

    def test_streamed_requests_reuse_model_and_audio_player(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            model_dir = Path(temporary_directory)
            (model_dir / "kokoro-v1.0.onnx").write_bytes(b"test")
            (model_dir / "voices-v1.0.bin").write_bytes(b"test")
            tts = FakeTTS()
            model_loads = 0
            player = FakePlayer()

            def load_model(_model: str, _voices: str) -> FakeTTS:
                nonlocal model_loads
                model_loads += 1
                return tts

            engine_instance = engine.SpeechEngine(
                model_dir,
                model_loader=load_model,
                player_factory=lambda _sample_rate: player,
            )
            output = StringIO()
            with patch.object(engine_instance, "_download_file"), redirect_stdout(output):
                asyncio.run(engine_instance._speak(1, "first"))
                asyncio.run(engine_instance._speak(2, "second"))

            events = [json.loads(line) for line in output.getvalue().splitlines()]
            self.assertEqual(model_loads, 1)
            self.assertEqual(tts.calls, 2)
            self.assertEqual(
                [event["chunks_generated"] for event in events if event["status"] == "generation_complete"],
                [2, 2],
            )
            self.assertEqual(
                [event["generated_audio_ms"] for event in events if event["status"] == "generation_complete"],
                [32, 32],
            )
            self.assertEqual(
                sum(event["status"] == "first_audio" for event in events), 2
            )

    def test_stream_errors_are_reported_and_stop_cancels_generation(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            model_dir = Path(temporary_directory)
            (model_dir / "kokoro-v1.0.onnx").write_bytes(b"test")
            (model_dir / "voices-v1.0.bin").write_bytes(b"test")
            tts = FakeTTS(sample_rate=16_000)
            player = FakePlayer()
            engine_instance = engine.SpeechEngine(
                model_dir,
                model_loader=lambda _model, _voices: tts,
                player_factory=lambda _sample_rate: player,
            )
            output = StringIO()
            with patch.object(engine_instance, "_download_file"), redirect_stdout(output):
                asyncio.run(engine_instance._speak(1, "wrong sample rate"))

            events = [json.loads(line) for line in output.getvalue().splitlines()]
            error = next(event for event in events if event["status"] == "error")
            self.assertIn("expected 24000 Hz", error["message"])

            class BlockingTTS(FakeTTS):
                async def create_stream(self, *_args: object, **_kwargs: object):
                    yield np.ones(512, dtype=np.float32), engine.SAMPLE_RATE
                    await asyncio.Event().wait()

            async def cancel_request() -> None:
                engine_instance._tts = BlockingTTS()
                task = asyncio.create_task(engine_instance._speak(2, "stop me"))
                engine_instance._current_task = task
                await asyncio.sleep(0.01)
                await engine_instance._cancel_current()

            stop_output = StringIO()
            with redirect_stdout(stop_output):
                asyncio.run(cancel_request())
            self.assertTrue(player.stopped)
            stopped_events = [
                json.loads(line)
                for line in stop_output.getvalue().splitlines()
                if json.loads(line)["status"] == "stopped"
            ]
            self.assertEqual(stopped_events, [{"status": "stopped", "request_id": 2}])

    def test_piper_speech_uses_its_sample_rate_and_reuses_the_loaded_voice(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            model_dir = Path(temporary_directory) / "models"
            voice_dir = Path(temporary_directory) / "voices"
            voice_dir.mkdir()
            (voice_dir / engine.PIPER_MODEL_NAME).write_bytes(b"model")
            (voice_dir / engine.PIPER_CONFIG_NAME).write_text("{}", encoding="utf-8")
            piper_voice = FakePiperVoice()
            loaded_paths: list[str] = []
            players: list[tuple[int, FakePlayer]] = []

            def create_player(sample_rate: int) -> FakePlayer:
                player = FakePlayer()
                players.append((sample_rate, player))
                return player

            engine_instance = engine.SpeechEngine(
                model_dir,
                voice_dir=voice_dir,
                piper_loader=lambda model_path: (
                    loaded_paths.append(model_path) or piper_voice
                ),
                player_factory=create_player,
            )
            output = StringIO()
            with redirect_stdout(output):
                asyncio.run(
                    engine_instance._speak(1, "A short reminder.", "en_GB-alba-medium")
                )
                asyncio.run(
                    engine_instance._speak(
                        2,
                        "First story sentence. Second story sentence.",
                        "en_GB-alba-medium",
                    )
                )

            events = [json.loads(line) for line in output.getvalue().splitlines()]
            self.assertEqual(len(loaded_paths), 1)
            self.assertEqual(
                [sample_rate for sample_rate, _player in players],
                [22_050],
            )
            self.assertEqual(
                piper_voice.calls,
                [
                    "A short reminder.",
                    "First story sentence.",
                    "Second story sentence.",
                ],
            )
            self.assertEqual(
                [
                    event["generated_audio_ms"]
                    for event in events
                    if event["status"] == "generation_complete"
                ],
                [23, 46],
            )

    def test_protocol_reports_invalid_commands_and_shuts_down_cleanly(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            engine_instance = engine.SpeechEngine(
                Path(temporary_directory), linnet_dir=Path(temporary_directory)
            )
            output = StringIO()
            input_stream = StringIO(
                'not json\n{"type":"stop"}\n{"type":"shutdown"}\n'
            )
            with patch.object(engine.sys, "stdin", input_stream), redirect_stdout(output):
                asyncio.run(engine_instance.run())

            events = [json.loads(line) for line in output.getvalue().splitlines()]
            self.assertEqual(events[0]["status"], "ready")
            self.assertEqual(events[1]["status"], "error")
            self.assertIn("Invalid command JSON", events[1]["message"])
            self.assertNotIn("stopped", [event["status"] for event in events])
            self.assertEqual(events[-1]["status"], "shutdown")

    @unittest.skipUnless(sys.platform == "win32", "Windows memory API")
    def test_windows_working_set_measurement_returns_a_value(self) -> None:
        self.assertIsInstance(engine._working_set_bytes(), int)


if __name__ == "__main__":
    unittest.main()
