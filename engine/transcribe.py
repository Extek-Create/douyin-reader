import argparse
import json
import os
import sys
import wave
from pathlib import Path

import numpy as np


def add_cuda_dll_dirs() -> None:
    root = Path(sys.prefix) / "Lib" / "site-packages" / "nvidia"
    for sub in ("cublas/bin", "cudnn/bin", "cuda_runtime/bin", "cufft/bin", "curand/bin"):
        path = root / sub
        if path.exists():
            os.environ["PATH"] = str(path) + os.pathsep + os.environ.get("PATH", "")
            if hasattr(os, "add_dll_directory"):
                try:
                    os.add_dll_directory(str(path))
                except OSError:
                    pass


add_cuda_dll_dirs()
from faster_whisper import WhisperModel


def read_wav(path: str, expected_rate: int = 16000) -> np.ndarray:
    with wave.open(path, "rb") as wf:
        channels = wf.getnchannels()
        sample_rate = wf.getframerate()
        width = wf.getsampwidth()
        raw = wf.readframes(wf.getnframes())
    if channels != 1 or sample_rate != expected_rate or width != 2:
        raise ValueError(f"需要 16kHz 单声道 16-bit WAV，实际 channels={channels}, rate={sample_rate}, width={width}")
    return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("audio")
    parser.add_argument("--model", default="small")
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--compute-type", default="int8")
    parser.add_argument("--download-root", required=True)
    parser.add_argument("--language", default="zh")
    args = parser.parse_args()
    audio = read_wav(args.audio)
    model = WhisperModel(args.model, device=args.device, compute_type=args.compute_type, download_root=args.download_root)
    segments, info = model.transcribe(audio, language=args.language or None, beam_size=5, vad_filter=True, vad_parameters={"min_silence_duration_ms": 500})
    items = []
    for segment in segments:
        items.append({"start": round(float(segment.start), 2), "end": round(float(segment.end), 2), "text": segment.text.strip()})
    sys.stdout.reconfigure(encoding="utf-8")
    print(json.dumps({"engine": "faster-whisper", "model": args.model, "device": args.device, "computeType": args.compute_type, "language": info.language, "duration": round(float(info.duration), 2), "segments": items, "text": "".join(item["text"] for item in items)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
