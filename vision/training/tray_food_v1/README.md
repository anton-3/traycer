# Tray food synthetic fine-tuning experiment

A real YOLO-World fine-tune, initialized from `yolov8s-worldv2.pt`. All 33 configured class strings remain in the dataset. Training uses Ultralytics `YOLOWorld.train` / `WorldTrainer`, not a replacement classifier or prompt-only tuning.

## Data and limits

- Eight new GPT Image training scenes: 102 manually drawn boxes.
- Two separately generated validation scenes: 26 boxes, used for checkpoint selection.
- Original six development/regression scenes: excluded from training and validation. Their previous failure analysis informed the new scene prompts, so they are not a pristine blind benchmark.
- The image source is entirely synthetic. Layout and visual style are correlated. Several classes have only one example; the validation set covers only a subset of the 33 labels. Real-world generalization, all-class performance, moving-camera tracking, and quantity estimation are not established.
- Food labels cover portions, not each fry/grain/floret. Sauce, crumbs, napkins and stripped bones are background. Constituents of a sandwich/taco/noodle dish are not labeled separately.
- Label rectangles were manually specified by the assistant and reviewed as overlays. They are approximate, not independent expert annotations.

`prompts.json` saves exact built-in GPT Image prompts. `source_images/` preserves original generated PNGs. `annotations.json` contains boxes in normalized 0..1000 coordinates. `reports/*_labels.jpg` makes every training/validation label inspectable. `provenance.json` records hashes and library versions.

## Reproduce

Run from the `vision` directory using its existing virtual environment:

```sh
.venv/bin/python training/tray_food_v1/prepare.py
.venv/bin/python scripts/finetune_food.py --name tray_food_v1_rerun
.venv/bin/python scripts/test_food_scoring.py
.venv/bin/python scripts/compare_food_checkpoints.py runs/finetune/tray_food_v1_rerun/weights/best.pt
```

Training uses 80 maximum epochs, MPS, 960-pixel images, batch 4, AdamW, learning rate 0.001, first 10 layers frozen, augmentation and validation-selected best checkpoint. Exact arguments and epoch metrics are under `runs/finetune/tray_food_v1/`. MPS reports some nondeterministic backward operations, so the fixed seed does not promise bit-identical retraining.

Both evaluation checkpoints use the saved production configuration, including resizing, class prompts, confidence thresholds, containment and tracker. No post-training threshold changes are included. Food-only matching uses class equality and IoU >= 0.5, matching one prediction to one portion. Duplicate or wrong-class food boxes count as false positives. This differs from the initial looser 16/28 manual recognition count. Repeated identical frames check the track-age gate, not motion robustness.

`prepare.py` preserves and reuses the existing `baseline_config.yaml` when rebuilding this dataset. To train on a new dataset, use a new versioned folder and retain a real, scene-separated evaluation set.

Training implementation reference: [Ultralytics WorldTrainer](https://docs.ultralytics.com/reference/models/yolo/world/train/).

## Completed result

80 epochs completed in approximately 177 seconds of training-loop time. Best checkpoint: epoch 70, selected on the two validation scenes. Saved separately at `vision/weights/tray-food-world-v1.pt`; SHA-256 and metrics are in `checkpoint.json`.

| Food-only metric | Baseline | Fine-tuned |
| --- | ---: | ---: |
| Correct portions, still | 14 / 28 | 22 / 28 |
| False food boxes, still | 27 | 1 |
| Precision, still | 34.1% | 95.7% |
| Recall, still | 50.0% | 78.6% |
| Correct portions, tracked frame 8 | 14 / 28 | 20 / 28 |
| False food boxes, tracked frame 8 | 23 | 1 |

The empty-dish scene has zero food detections for both checkpoints. Food classification improves substantially, but the candidate is still a prototype. It misses pizza and bagel, misses rice/chicken/sandwich in the crowded scene, and labels one pile of fries as pasta. The small pasta and rice leftovers appear in still mode but disappear in tracking. Nonfood review found regressions: soda can is missed and an empty bowl is called a cup; the water bottle remains a cup. All 14 trays are detected, with some loose boundaries.

The default application model and running server have not been changed. To try the candidate with the current app configuration, run from `vision`:

```sh
TRAYCER_DETECTOR_MODEL=weights/tray-food-world-v1.pt .venv/bin/python -m traycer_vision.server
```

If the normal server is already using port 8000, use `TRAYCER_SERVER_PORT=8001` as an additional environment variable for a separate trial. Removing the model override uses the existing configured model again. Check real tray footage and the known regressions before making this the default.

Open `reports/comparison/report.html` for all six before/after images. No additional checkpoint or threshold was selected using these regression results.
