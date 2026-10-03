"""Build the Traycer website with Python's standard library.

From the repository root: python3 frontend/scripts/build.py
The vision service serves frontend/dist/index.html at /, dashboard.html at /dashboard
and simulation.html at /simulation.
"""
from base64 import b64encode
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PAGES = {"index.html": "app.js", "dashboard.html": "dashboard.js", "simulation.html": "simulation.js"}


def build() -> list[Path]:
    fonts = []
    for filename, family, weight in (
        ("Aspekta-400.woff2", "Aspekta", 400),
        ("Aspekta-600.woff2", "Aspekta", 600),
        ("RobotoMono-Regular.woff2", "Roboto Mono", 400),
    ):
        encoded = b64encode((ROOT / "assets" / "fonts" / filename).read_bytes()).decode("ascii")
        fonts.append(f"@font-face{{font-family:'{family}';font-weight:{weight};font-style:normal;"
                     f"font-display:swap;src:url(data:font/woff2;base64,{encoded}) format('woff2');}}")
    css = (ROOT / "src" / "styles.css").read_text()
    outputs = []
    for page, script in PAGES.items():
        html = (ROOT / "src" / page).read_text()
        for marker, value in {
            "FONTS": "\n".join(fonts),
            "CSS": css,
            "JS": (ROOT / "src" / script).read_text(),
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
