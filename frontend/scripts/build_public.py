"""Export the public landing page without the local vision service.

Run from the repository root: python3 frontend/scripts/build_public.py
Upload frontend/public-dist/ to a static host. No secrets or camera records
are included. The existing app links open a short live-demo notice.
"""
from pathlib import Path
from shutil import copytree, rmtree
import json

from build import build

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / "public-dist"


def export():
    build()
    DEST.mkdir(exist_ok=True)
    # Keep Vercel's local project link across exports so redeploys update the
    # same site. Remove only the generated public content.
    for item in DEST.iterdir():
        if item.name in (".vercel", ".gitignore"):
            continue
        if item.is_dir():
            rmtree(item)
        else:
            item.unlink()
    html = (ROOT / "dist/index.html").read_text()
    # Keep the landing's design and interactions while making every app link
    # useful on a host that has no camera API or simulation server.
    for route in ("/live", "/dashboard", "/simulation"):
        html = html.replace(f'href="{route}"', 'href="/demo.html"')
    (DEST / "index.html").write_text(html)
    copytree(ROOT / "dist/assets", DEST / "assets")
    notice = '''<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#dbeadf">
<title>Traycer — Live demo</title>
<link rel="icon" href="/assets/brand/traycer-favicon.svg">
<style>
@font-face{font-family:Manrope;src:url('/assets/fonts/Manrope-Latin.woff2') format('woff2');font-weight:200 800;font-display:swap}
*{box-sizing:border-box}body{margin:0;background:#f6f3eb;color:#172d31;font-family:Manrope,Arial,sans-serif;min-height:100vh;display:grid;place-items:center;padding:32px}
main{max-width:650px}a{color:inherit}h1{font-size:clamp(40px,8vw,72px);line-height:1.05;letter-spacing:-.055em;margin:32px 0}p{font-size:18px;line-height:1.7}.tag{background:#dbeadf;display:inline-block;border-radius:999px;padding:10px 18px;font-size:14px}.back{display:inline-block;background:#172d31;color:#f6f3eb;padding:16px 24px;border-radius:999px;text-decoration:none;margin-top:20px}.logo{font-weight:800;font-size:24px;letter-spacing:-.04em;text-decoration:none}
</style></head><body><main>
<a class="logo" href="/">traycer</a><br><br>
<span class="tag">MHacks 2026 · Live demo</span>
<h1>See every tray.<br>Waste less.</h1>
<p>Traycer's camera, live dashboard, and cafeteria simulation are available at our live demo. This website shares the story, visuals, and examples behind the project.</p>
<p>Explore how we turn leftovers into insights about food, carbon, water, and the next meal.</p>
<a class="back" href="/#how-it-works">See how it works ↗</a>
</main></body></html>'''
    (DEST / "demo.html").write_text(notice)
    (DEST / "404.html").write_text(notice)
    (DEST / "vercel.json").write_text(json.dumps({"framework": None, "buildCommand": "", "installCommand": "", "cleanUrls": False}, indent=2) + "\n")
    print(f"Public landing exported to {DEST}")


if __name__ == "__main__":
    export()
