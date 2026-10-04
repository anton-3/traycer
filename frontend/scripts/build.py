"""Build the Traycer website with Python's standard library.

From the repository root: python3 frontend/scripts/build.py
The vision service serves the landing page at / and the camera workspace at /live.
Dashboard and simulation pages retain their existing routes.
"""
from base64 import b64encode
import json
from pathlib import Path
import re
from shutil import copytree

ROOT = Path(__file__).resolve().parents[1]
# Keep the camera template named index.html so existing UI contract tests and
# integrations can continue reading the same source file.
PAGES = {
    "index.html": ("landing.html", "landing.js"),
    "live.html": ("index.html", "app.js"),
    "dashboard.html": ("dashboard.html", "dashboard.js"),
    "simulation.html": ("simulation.html", "simulation.js"),
}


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
    for page, (template, _) in PAGES.items():
        if page == "index.html":
            continue
        source = (ROOT / "src" / template).read_text()
        route = "/" + Path(page).stem
        routes[route] = {
            "html": re.search(r"<main\b[\s\S]*?</main>", source).group(),
            "title": re.search(r"<title>(.*?)</title>", source).group(1),
            "skipLabel": re.search(r'class="skip-link"[^>]*>(.*?)</a>', source).group(1),
        }
    # Only trusted build-time templates and known controllers enter the registry.
    # Escaping '<' keeps HTML template text inert inside the enclosing script.
    registry = json.dumps(routes, ensure_ascii=False).replace("<", "\\u003c")
    scripts = [(ROOT / "src" / "navigation.js").read_text()]
    scripts.extend((ROOT / "src" / script).read_text() for page, (_, script) in PAGES.items() if page != "index.html")
    javascript = "\n".join(scripts)
    outputs = []
    for output_name, (template, script) in PAGES.items():
        html = (ROOT / "src" / template).read_text()
        route = "/" + Path(output_name).stem
        initialize = f"globalThis.TraycerNavigation.start({{routes:{registry},initialPath:{json.dumps(route)}}});"
        page_js = (ROOT / "src" / script).read_text() if output_name == "index.html" else "\n".join([javascript, initialize, appearance])
        for marker, value in {
            "FONTS": "\n".join(fonts),
            "CSS": css,
            "JS": page_js,
        }.items():
            html = html.replace(f"/* BUILD:{marker} */", value)
        if "/* BUILD:LANDING_CSS */" in html:
            html = html.replace("/* BUILD:LANDING_CSS */", (ROOT / "src" / "landing.css").read_text())
        output = ROOT / "dist" / output_name
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(html)
        outputs.append(output)
    # Rendered art and the self-hosted 3D module remain cacheable, separate files.
    copytree(ROOT / "assets", ROOT / "dist" / "assets", dirs_exist_ok=True)
    return outputs


if __name__ == "__main__":
    for path in build():
        print(f"Built {path}")
