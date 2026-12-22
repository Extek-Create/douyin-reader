import argparse
import json
import sys
import tempfile
from pathlib import Path

import yaml
from rapidocr_onnxruntime import RapidOCR
from rapidocr_onnxruntime.utils import read_yaml

DEFAULT_CFG = Path(__file__).resolve().parent / ".venv" / "Lib" / "site-packages" / "rapidocr_onnxruntime" / "config.yaml"


def build_engine(device: str) -> RapidOCR:
    if device != "dml":
        return RapidOCR()
    config = read_yaml(str(DEFAULT_CFG))
    for section in ("Det", "Cls", "Rec"):
        if section in config:
            config[section]["use_dml"] = True
            config[section]["use_cuda"] = False
    tmp = Path(__file__).resolve().parent / "rapidocr_dml.yaml"
    tmp.write_text(yaml.safe_dump(config, allow_unicode=True), encoding="utf-8")
    return RapidOCR(config_path=str(tmp))


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("images", nargs="+")
    parser.add_argument("--min-score", type=float, default=0.35)
    parser.add_argument("--device", default="cpu", choices=["cpu", "dml"])
    args = parser.parse_args()
    engine = build_engine(args.device)
    frames = []
    for path in args.images:
        result, _ = engine(path)
        lines = []
        for item in result or []:
            text = str(item[1]).strip()
            score = float(item[2])
            if text and score >= args.min_score:
                box = [[round(float(x), 1), round(float(y), 1)] for x, y in item[0]]
                lines.append({"text": text, "score": round(score, 3), "box": box})
        frames.append({"image": path, "lines": lines, "text": "\n".join(line["text"] for line in lines)})
    sys.stdout.reconfigure(encoding="utf-8")
    print(json.dumps({"engine": "rapidocr-onnxruntime", "device": args.device, "frames": frames}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
