# GPT-6.1 Sol tray validation — 2026-10-04

Seven existing images were submitted through `estimate_tray` to the live OpenAI API, without detector food hints. Settings: `gpt-6.1-sol`, low reasoning effort, 4,096 completion tokens, 30-second SDK timeout, 1,024-pixel maximum crop side, two concurrent calls. The original prompt, serving definitions, strict JSON schema, and capture-review threshold were retained.

All seven requests returned successfully with usable food estimates and capture reviews. All seven capture-validity decisions matched the visual expectations. Six of seven combined checks passed; one pizza quantity estimate exceeded the predeclared visual-reference range. These are spot checks, not a benchmark showing improved accuracy or measured food mass.

| Image (relative to `vision/`) | Expected behavior | GPT-6.1 Sol result | Latency |
| --- | --- | --- | --- |
| `snapshots/22c51a2a2fa5.jpg` | Accept sliced bagel half; fraction 0.4–0.6 | Bagel 0.5, 50 g; accepted | 4.10 s |
| `snapshots/da4fa542bf71.jpg` | Accept low-resolution bagel half; fraction 0.4–0.6 | Bagel 0.5, 50 g; accepted | 4.52 s |
| `snapshots/6aa6f7244f33.jpg` | Accept pizza remnant; fraction 0.1–0.6 | Pizza 0.65, 91 g; accepted; quantity check failed | 4.28 s |
| `samples/real_pizza_plate.jpg` | Accept pizza; fraction 0.8–1.0 | Pizza 1.0, 260 g; two slices; accepted | 3.13 s |
| `snapshots/c877e367246f.jpg` | Keep severely blurred capture pending | Pending; tentative rice estimate at 0.4 quantity confidence | 6.45 s |
| `snapshots/3195087720d6.jpg` | Reject laptop capture; no food | Rejected; no items | 4.37 s |
| `samples/synthetic_eval_2026-10-03/images/06_empty_control.png` | Accept empty center tray; no food | Accepted; no items | 3.93 s |

The empty-tray image was cropped to normalized coordinates `(0.34, 0.17, 0.66, 0.82)` to isolate one returned tray. It is synthetic; the other six images are real photographs. Saved `snapshots/` images are local runtime captures and are not tracked in Git. The two sample images are tracked. Raw responses, input paths, crop, expectations, settings, and the failed check are in [results.json](results.json).

The pizza-remnant discrepancy was investigated with the same image and no food hints. GPT-4.1 returned fraction 0.3, 42 g in 1.68 seconds; GPT-6.1 Sol at medium effort returned 0.8, 112 g in 6.21 seconds. More reasoning did not resolve this example. Neither estimate has a weighed ground truth. Low effort remains the default for this latency-sensitive task; quantity accuracy requires broader evaluation against measured portions. No prompt was tuned to this one image, and the failed check was retained.

The suite's latency range was 3.13–6.45 seconds (median 4.28 seconds). An initial separate bagel-half smoke call also returned fraction 0.5 and 50 g in 4.62 seconds. No validation call updated observation history, accepted or rejected stored captures, or wrote to SpacetimeDB.

Offline validation:

```bash
cd vision
uv run python scripts/test_vlm.py        # 19/19 passed
uv run python scripts/test_vlm_review.py # 52/52 passed
```

To repeat the pizza-remnant check when its local capture is available:

```bash
uv run python scripts/vlm_still.py snapshots/6aa6f7244f33.jpg --provider openai --model gpt-6.1-sol --effort low
```

Individual API outputs may vary. Historical observations keep their original estimates. Restart the vision service to apply the new default to subsequent captures.
