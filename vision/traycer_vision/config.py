"""Config loading: config.yaml plus TRAYCER_<SECTION>_<KEY> env overrides.

    cfg = load_config()
    cfg.server.port            # attribute access
    cfg["detector"]["classes"] # plain dict access also works (Config is a dict)

Env overrides are coerced to the type of the existing YAML value:
    TRAYCER_SOURCE_KIND=file          -> str
    TRAYCER_SERVER_PORT=9000          -> int
    TRAYCER_DETECTOR_CONF=0.3         -> float
    TRAYCER_ANNOTATE_SHOW_HUD=false   -> bool
    TRAYCER_DETECTOR_CLASSES=tray,plate,fries   -> list (comma separated or JSON)
    TRAYCER_ANNOTATE_COLORS='{"tray":[0,255,0]}' -> dict (JSON)
Keys not present in the YAML are added with a YAML-parsed value
(e.g. TRAYCER_DETECTOR_ENABLED=0 adds detector.enabled = 0).
TRAYCER_CONFIG=/path/to/other.yaml picks a different config file.
"""
from __future__ import annotations

import json
import logging
import os
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import yaml

log = logging.getLogger(__name__)

ENV_PREFIX = "TRAYCER_"
CONFIG_PATH_ENV = "TRAYCER_CONFIG"
# vision/ directory (parent of the traycer_vision package)
PROJECT_DIR = Path(__file__).resolve().parent.parent
_TRUE = {"1", "true", "yes", "on", "y"}
_FALSE = {"0", "false", "no", "off", "n", ""}


class Config(dict):
    """A dict with attribute access. Nested dicts are converted recursively."""

    def __init__(self, data: Mapping[str, Any] | None = None) -> None:
        super().__init__({k: _wrap(v) for k, v in (data or {}).items()})

    def __getattr__(self, name: str) -> Any:
        if name.startswith("__"):
            raise AttributeError(name)
        try:
            return self[name]
        except KeyError:
            raise AttributeError(f"config has no key {name!r}") from None

    def __setattr__(self, name: str, value: Any) -> None:
        self[name] = _wrap(value)

    def to_dict(self) -> dict[str, Any]:
        return {k: v.to_dict() if isinstance(v, Config) else v for k, v in self.items()}


def _wrap(value: Any) -> Any:
    if isinstance(value, Mapping) and not isinstance(value, Config):
        return Config(value)
    if isinstance(value, list):
        return [_wrap(v) for v in value]
    return value


def resolve_path(path: str | os.PathLike[str]) -> Path:
    """Resolve a config-relative path: as given if it exists, else relative to vision/."""
    p = Path(path).expanduser()
    if p.is_absolute() or p.exists():
        return p
    candidate = PROJECT_DIR / p
    return candidate if candidate.exists() else p


def load_config(path: str | os.PathLike[str] = "config.yaml") -> Config:
    """Load YAML config and apply TRAYCER_* env overrides."""
    cfg_path = resolve_path(os.environ.get(CONFIG_PATH_ENV) or path)
    with open(cfg_path, encoding="utf-8") as f:
        data = yaml.safe_load(f) or {}
    if not isinstance(data, dict):
        raise ValueError(f"{cfg_path}: top level must be a mapping")
    cfg = Config(data)
    apply_env_overrides(cfg, os.environ)
    return cfg


def apply_env_overrides(cfg: Config, environ: Mapping[str, str]) -> None:
    # Longest section first so a hypothetical "source_x" section would win over "source".
    sections = sorted((k for k, v in cfg.items() if isinstance(v, Config)), key=len, reverse=True)
    for env_key, raw in sorted(environ.items()):
        if not env_key.startswith(ENV_PREFIX) or env_key == CONFIG_PATH_ENV:
            continue
        rest = env_key[len(ENV_PREFIX):].lower()
        section = next((s for s in sections if rest.startswith(s + "_")), None)
        if section is None:
            log.warning("ignoring %s: no config section matches", env_key)
            continue
        key = rest[len(section) + 1:]
        node: Config = cfg[section]
        try:
            node[key] = _wrap(coerce(raw, node.get(key)))
        except ValueError as e:
            raise ValueError(f"{env_key}={raw!r}: {e}") from None
        log.info("config override %s.%s = %r (from %s)", section, key, node[key], env_key)


def coerce(raw: str, current: Any) -> Any:
    """Convert an env string to the type of the current config value."""
    if isinstance(current, bool):
        return _to_bool(raw)
    if isinstance(current, int):
        return int(raw)
    if isinstance(current, float):
        return float(raw)
    if isinstance(current, (list, dict)):
        return _to_container(raw, current)
    if current is None:
        return yaml.safe_load(raw)
    return raw


def _to_bool(raw: str) -> bool:
    v = raw.strip().lower()
    if v in _TRUE:
        return True
    if v in _FALSE:
        return False
    raise ValueError("expected a boolean (true/false/1/0)")


def _to_container(raw: str, current: list | dict) -> Any:
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        parsed = None
    want = dict if isinstance(current, dict) else list
    if isinstance(parsed, want):
        return parsed
    if isinstance(current, dict):
        raise ValueError("expected a JSON object")
    items = [s.strip() for s in raw.split(",") if s.strip()]
    if current and not isinstance(current[0], (list, dict)):
        return [coerce(s, current[0]) for s in items]
    return items
