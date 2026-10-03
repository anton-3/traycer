"""Reproduce the synthetic tray smoke test without changing detector settings.

Run from vision: .venv/bin/python scripts/evaluate_synthetic.py
Repeated identical frames exercise tracking gates, not real motion robustness.
"""
import hashlib
import json
import sys
from pathlib import Path

import cv2
import yaml

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from traycer_vision.annotate import annotate
from traycer_vision.capture import resize_max_side
from traycer_vision.detector import Detector


def main():
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--suite', type=Path, default=ROOT / 'samples/synthetic_eval_2026-10-03')
    args = parser.parse_args()
    suite = args.suite.resolve()
    cfg = yaml.safe_load((ROOT / 'config.yaml').read_text())
    (suite / 'config_snapshot.yaml').write_text(yaml.safe_dump(cfg, sort_keys=False))
    cfg['detector']['model'] = str((ROOT / cfg['detector']['model']).resolve())
    detector = Detector(cfg)
    results = {'device': detector.device, 'model_sha256': hashlib.sha256(Path(detector.model_path).read_bytes()).hexdigest(), 'scenes': []}
    draw_cfg = dict(cfg, annotate=dict(cfg['annotate'], show_hud=False))
    (suite / 'annotated').mkdir(exist_ok=True)
    for path in sorted((suite / 'images').glob('*.png')):
        frame = cv2.imread(str(path))
        if frame is None:
            raise ValueError(f'Cannot read {path}')
        frame = resize_max_side(frame, cfg['source']['max_side'])
        still = detector.predict(frame)
        cv2.imwrite(str(suite / 'annotated' / f'{path.stem}_still.jpg'), annotate(frame, still, {}, cfg=draw_cfg))
        detector.reset()
        tracked = []
        for _ in range(8):
            detections = detector.track(frame)
            tracked.append([d.model_dump() for d in detections])
        cv2.imwrite(str(suite / 'annotated' / f'{path.stem}_tracked.jpg'), annotate(frame, detections, {}, cfg=draw_cfg))
        result = {'id': path.stem, 'frame_size': list(frame.shape[1::-1]), 'still': [d.model_dump() for d in still], 'tracking_frames': tracked}
        results['scenes'].append(result)
        print(path.stem, 'still:', ', '.join(f'{d.cls} {d.conf:.2f}' for d in still), 'tracked:', ', '.join(d.cls for d in detections), flush=True)
    (suite / 'results.json').write_text(json.dumps(results, indent=2))


if __name__ == '__main__':
    main()
