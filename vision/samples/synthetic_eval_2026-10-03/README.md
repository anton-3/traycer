# Synthetic tray evaluation — October 3, 2026

Generated six images with built-in GPT Image, spanning 14 trays. Current YOLO-World v2 small recognizes 16/28 visually reviewed food portions with a correct label at the correct location (57%). This optimistic count allows contradictory extra labels; all five food-containing scenes have errors. Empty-dish control has zero false food detections. Repeated-frame tracking retains the same correctly recognized portions and many false labels. No model or config tuning was performed.

Manual visual review of actual generated images and normalized prediction boxes. One item is a visible food portion or whole fruit/pastry, not each fry or floret. A correct result requires the right class at the right location; extra contradictory labels do not invalidate a hit but are reported. This is an optimistic recognition count, not mAP, precision, or a real-world accuracy estimate. Stripped bone in scene 02 is excluded from edible-food count.

Open `report.html` for originals, annotations, and per-scene findings. `prompts.json` contains the exact prompts; `results.json` contains still detections and eight tracking frames per scene; `config_snapshot.yaml` preserves settings. `review.json` stores manual food matches by index into saved still predictions.

From the vision directory: `.venv/bin/python scripts/evaluate_synthetic.py`. Inference uses production source resizing and detector settings. This does not exercise networking, camera ingestion, dashboard, real motion, or waste quantity estimation. After inference changes, manually re-review matches before rebuilding the report with `.venv/bin/python samples/synthetic_eval_2026-10-03/build_report.py`.
