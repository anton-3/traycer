"""Draw Traycer detections + HUD onto a frame with OpenCV.

    out = annotate(frame_bgr, dets, hud, cfg=None)   # returns a NEW frame

hud: {"source": "live"|"recorded", "fps": float|None, "connected": bool,
      "clock": "12:24:17 PM", "camera_id": "phone-1"}

Chip text uses `detector.display_names` (prompt -> short label, e.g.
"french fries" -> "fries"); Detection.cls itself stays the raw prompt.
Colors are looked up by raw prompt first, then by display name, then default.
"""
from __future__ import annotations

from pathlib import Path
from typing import Any, Sequence

import cv2
import numpy as np

from traycer_vision.schema import CONTAINER_CLASSES, Detection

_CONFIG_PATH = Path(__file__).resolve().parent.parent / "config.yaml"
_default_cfg: dict | None = None
_style_cache: dict[int, "_Style"] = {}

FONT = cv2.FONT_HERSHEY_SIMPLEX
TEXT_DARK = (20, 20, 20)
WHITE = (255, 255, 255)
RED = (60, 60, 255)
DEFAULT_COLOR = (40, 170, 255)


def _get(obj: Any, key: str, default: Any = None) -> Any:
    if obj is None:
        return default
    if isinstance(obj, dict):
        return obj.get(key, default)
    try:
        return obj[key]
    except (KeyError, TypeError, IndexError, AttributeError):
        pass
    return getattr(obj, key, default)


def _items(obj: Any) -> dict:
    if obj is None:
        return {}
    if isinstance(obj, dict):
        return obj
    if hasattr(obj, "model_dump"):
        return obj.model_dump()
    if hasattr(obj, "items"):
        return dict(obj.items())
    return dict(vars(obj)) if hasattr(obj, "__dict__") else {}


def _load_default_cfg() -> dict:
    global _default_cfg
    if _default_cfg is None:
        try:
            import yaml

            with open(_CONFIG_PATH) as f:
                _default_cfg = yaml.safe_load(f) or {}
        except OSError:
            _default_cfg = {}
    return _default_cfg


class _Style:
    def __init__(self, cfg: Any):
        acfg = _get(cfg, "annotate", {}) or {}
        dcfg = _get(cfg, "detector", {}) or {}
        self.colors = {str(k): tuple(int(c) for c in v) for k, v in _items(_get(acfg, "colors", {})).items()}
        self.default_color = self.colors.get("default", DEFAULT_COLOR)
        self.display = {str(k): str(v) for k, v in _items(_get(dcfg, "display_names", {})).items()}
        self.box_thickness = float(_get(acfg, "box_thickness", 3))
        self.font_scale = float(_get(acfg, "font_scale", 0.7))
        self.show_hud = bool(_get(acfg, "show_hud", True))
        self.show_track_id = bool(_get(acfg, "show_track_id", False))

    def label(self, cls: str) -> str:
        return self.display.get(cls, cls)

    def color(self, cls: str) -> tuple[int, int, int]:
        c = self.colors.get(cls)
        if c is None:
            c = self.colors.get(self.display.get(cls, ""), self.default_color)
        return c

    def is_container(self, cls: str) -> bool:
        return cls in CONTAINER_CLASSES or self.display.get(cls) in CONTAINER_CLASSES


def _style(cfg: Any) -> _Style:
    if cfg is None:
        cfg = _load_default_cfg()
    key = id(cfg)
    st = _style_cache.get(key)
    if st is None:
        if len(_style_cache) > 8:
            _style_cache.clear()
        st = _style_cache[key] = _Style(cfg)
    return st


def _chip(img: np.ndarray, text: str, x: int, y_bottom: int, scale: float, thick: int,
          bg: tuple[int, int, int], fg: tuple[int, int, int], pad: int, alpha: float = 1.0) -> tuple[int, int]:
    """Filled label chip whose bottom-left corner is (x, y_bottom). Returns (w, h) of the chip."""
    H, W = img.shape[:2]
    (tw, th), base = cv2.getTextSize(text, FONT, scale, thick)
    cw, ch = tw + 2 * pad, th + base + 2 * pad
    x1 = int(min(max(0, x), max(0, W - cw)))
    y1 = int(min(max(0, y_bottom - ch), max(0, H - ch)))
    x2, y2 = min(W, x1 + cw), min(H, y1 + ch)
    if alpha >= 1.0:
        cv2.rectangle(img, (x1, y1), (x2, y2), bg, -1)
    else:
        roi = img[y1:y2, x1:x2]
        cv2.addWeighted(roi, 1.0 - alpha, np.full_like(roi, bg), alpha, 0, dst=roi)
    cv2.putText(img, text, (x1 + pad, y2 - pad - base), FONT, scale, fg, thick, cv2.LINE_AA)
    return cw, ch


def annotate(frame: np.ndarray, dets: Sequence[Detection], hud: dict | None = None, cfg: Any = None) -> np.ndarray:
    st = _style(cfg)
    out = frame.copy()
    H, W = out.shape[:2]
    s = max(H, W) / 1280.0  # tuned at 1280; scales down cleanly to 640
    box_t = max(2, int(round(st.box_thickness * s)))
    fscale = max(0.4, st.font_scale * 0.8 * s)
    ftxt = max(1, int(round(1.6 * s)))
    pad = max(3, int(round(6 * s)))

    # Draw containers first so food chips render on top of them.
    for d in sorted(dets, key=lambda d: not st.is_container(d.cls)):
        x1, y1 = int(d.bbox[0] * W), int(d.bbox[1] * H)
        x2, y2 = int(d.bbox[2] * W), int(d.bbox[3] * H)
        color = st.color(d.cls)
        cv2.rectangle(out, (x1, y1), (x2, y2), color, box_t, cv2.LINE_AA)
        text = f"{st.label(d.cls)} {d.conf:.2f}"
        if st.show_track_id and d.track_id is not None:
            text += f" #{d.track_id}"
        sc = fscale * (1.12 if st.is_container(d.cls) else 1.0)
        (_, th), base = cv2.getTextSize(text, FONT, sc, ftxt)
        ch = th + base + 2 * pad
        # Above the box when there's room, otherwise tucked inside its top edge.
        yb = y1 - box_t // 2 if y1 - ch >= 0 else y1 + ch
        _chip(out, text, x1 - box_t // 2, yb, sc, ftxt, color, TEXT_DARK, pad)

    if hud and st.show_hud:
        _draw_hud(out, hud, s, pad)
    return out


def _draw_hud(img: np.ndarray, hud: dict, s: float, pad: int) -> None:
    H, W = img.shape[:2]
    margin = max(8, int(round(16 * s)))
    hscale = max(0.45, 0.62 * s)
    ht = max(1, int(round(1.6 * s)))
    hpad = max(5, int(round(10 * s)))
    clock = str(hud.get("clock") or "")
    if not hud.get("connected", True):
        text, fg = "CAMERA DISCONNECTED", RED
    else:
        tag = "RECORDED" if hud.get("source") in ("recorded", "file") else "LIVE CAM"
        text, fg = f"{tag}  {clock}".rstrip(), WHITE
    (_, th), base = cv2.getTextSize(text, FONT, hscale, ht)
    _chip(img, text, margin, margin + th + base + 2 * hpad, hscale, ht, (0, 0, 0), fg, hpad, alpha=0.6)

    fps = hud.get("fps")
    if fps is not None:
        ftext = f"{float(fps):.1f} FPS"
        fs = hscale * 0.8
        (tw, th), base = cv2.getTextSize(ftext, FONT, fs, ht)
        cw = tw + 2 * hpad
        _chip(img, ftext, W - margin - cw, margin + th + base + 2 * hpad, fs, ht, (0, 0, 0), WHITE, hpad, alpha=0.6)
