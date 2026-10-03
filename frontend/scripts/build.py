"""Build the Traycer website with Python's standard library.

From the repository root: python3 frontend/scripts/build.py
The vision service serves frontend/dist/index.html at /, dashboard.html at /dashboard
and simulation.html at /simulation.
"""
from base64 import b64encode
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
PAGES = {"index.html": "app.js", "dashboard.html": "dashboard.js", "simulation.html": "simulation.js"}


def build() -> list[Path]:
    fonts = []
    for filename, family, weight in (
        ("Manrope-Latin.woff2", "Manrope", "200 800"),
        ("Aspekta-400.woff2", "Aspekta", 400),
        ("Aspekta-600.woff2", "Aspekta", 600),
        ("RobotoMono-Regular.woff2", "Roboto Mono", 400),
    ):
        encoded = b64encode((ROOT / "assets" / "fonts" / filename).read_bytes()).decode("ascii")
        fonts.append(f"@font-face{{font-family:'{family}';font-weight:{weight};font-style:normal;"
                     f"font-display:swap;src:url(data:font/woff2;base64,{encoded}) format('woff2');}}")
    css = (ROOT / "src" / "styles.css").read_text()
    appearance = (ROOT / "src" / "appearance.js").read_text()
    routes = {}
    for page in PAGES:
        source = (ROOT / "src" / page).read_text()
        route = "/" if page == "index.html" else "/" + Path(page).stem
        routes[route] = {
            "html": re.search(r"<main\b[\s\S]*?</main>", source).group(),
            "title": re.search(r"<title>(.*?)</title>", source).group(1),
            "skipLabel": re.search(r'class="skip-link"[^>]*>(.*?)</a>', source).group(1),
        }
    # Only trusted build-time templates and known controllers enter the registry.
    # Escaping '<' keeps HTML template text inert inside the enclosing script.
    registry = json.dumps(routes, ensure_ascii=False).replace("<", "\\u003c")
    scripts = [(ROOT / "src" / "navigation.js").read_text()]
    scripts.extend((ROOT / "src" / script).read_text() for script in PAGES.values())
    javascript = "\n".join(scripts)
    outputs = []
    for page in PAGES:
        html = (ROOT / "src" / page).read_text()
        route = "/" if page == "index.html" else "/" + Path(page).stem
        initialize = f"globalThis.TraycerNavigation.start({{routes:{registry},initialPath:{json.dumps(route)}}});"
        for marker, value in {
            "FONTS": "\n".join(fonts),
            "CSS": css,
            "JS": "\n".join([javascript, initialize, appearance]),
        }.items():
            html = html.replace(f"/* BUILD:{marker} */", value)
        output = ROOT / "dist" / page
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(html)
        outputs.append(output)
    return outputs


if __name__ == "__main__":
    for path in build():
        print(f"Built {path}")
