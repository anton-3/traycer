"""Connect an Android phone camera to Traycer over a USB data cable.

Run from the repository root: python3 vision/scripts/connect_usb.py
Uses only Python's standard library and Android SDK Platform Tools (adb).
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from urllib.error import URLError
from urllib.request import ProxyHandler, build_opener


class SetupError(Exception):
    """A setup problem with an actionable message for the presenter."""


def find_adb(explicit: str | None = None) -> str:
    if explicit:
        found = shutil.which(explicit)
        if found:
            return found
        raise SetupError(f"Cannot run adb at {explicit!r}. Check --adb or install Android SDK Platform Tools.")
    found = shutil.which("adb")
    if found:
        return found
    roots = [Path.home() / "Library/Android/sdk", Path.home() / "Android/Sdk"]
    roots[:0] = [Path(os.environ[key]) for key in ("ANDROID_HOME", "ANDROID_SDK_ROOT") if os.environ.get(key)]
    for root in roots:
        candidate = root / "platform-tools" / ("adb.exe" if os.name == "nt" else "adb")
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    raise SetupError("Android USB tools are missing. On this Mac, install them before the demo:\n"
                     "  brew install --cask android-platform-tools\n"
                     "Or download Android SDK Platform Tools and pass --adb /path/to/adb.")


def adb_run(adb: str, *args: str) -> str:
    # -d selects a USB transport even if wireless debugging or an emulator is available.
    # Do not inherit a remote ADB server or device selection from the shell.
    env = dict(os.environ)
    for key in ("ANDROID_SERIAL", "ADB_SERVER_SOCKET", "ANDROID_ADB_SERVER_ADDRESS", "ANDROID_ADB_SERVER_PORT"):
        env.pop(key, None)
    try:
        result = subprocess.run([adb, "-H", "localhost", "-P", "5037", "-d", *args],
                                capture_output=True, text=True, timeout=15, env=env)
    except subprocess.TimeoutExpired as exc:
        raise SetupError("USB command timed out. Unlock the phone, reconnect its cable, and rerun this command.") from exc
    except OSError as exc:
        raise SetupError(f"Could not run adb: {exc}") from exc
    output = "\n".join(part.strip() for part in (result.stdout, result.stderr) if part.strip())
    if result.returncode:
        if "unauthorized" in output.lower():
            hint = 'Unlock the phone and accept "Allow USB debugging?", then rerun this command.'
        elif "more than one" in output.lower():
            hint = "Connect just one Android phone by USB, then rerun this command."
        else:
            hint = ("Connect the Android phone with a USB data cable, enable Developer options > USB debugging, "
                    "and accept the phone's authorization prompt. If it only charges, try File transfer in USB preferences.")
        raise SetupError(f"{hint}\nADB: {output or 'command failed'}")
    return output if args and args[0] == "shell" else result.stdout.strip()


def check_service(port: int) -> None:
    # Always loopback, without system HTTP proxies: USB must work with no Internet.
    try:
        with build_opener(ProxyHandler({})).open(f"http://127.0.0.1:{port}/health", timeout=5) as response:
            health = json.load(response)
    except (OSError, URLError, ValueError) as exc:
        raise SetupError(f"Cannot reach Traycer on localhost:{port}. Start the vision service first:\n"
                         "  cd vision && uv run python -m traycer_vision.server\n"
                         "If it uses another port, pass --port NUMBER.") from exc
    if not isinstance(health, dict) or health.get("ok") is not True or "source" not in health:
        raise SetupError(f"localhost:{port} did not return Traycer camera health. Check the service and --port.")
    if health["source"] != "push":
        raise SetupError(f"Traycer is using source {health['source']!r}. Phone cameras need source.kind=push.\n"
                         "Restart it with TRAYCER_SOURCE_KIND=push; do not start a second vision service.")


def reverse_target(listing: str, remote: str) -> str | None:
    for line in listing.splitlines():
        fields = line.split()
        if len(fields) >= 3 and fields[-2] == remote:
            return fields[-1]
    return None


def configure_reverse(adb: str, port: int, phone_port: int, disconnect: bool = False) -> None:
    remote, local = f"tcp:{phone_port}", f"tcp:{port}"
    existing = reverse_target(adb_run(adb, "reverse", "--list"), remote)
    if existing is not None and existing != local:
        raise SetupError(f"Phone port {phone_port} already forwards to {existing}. "
                         "Choose a different --phone-port; the existing connection was left in place.")
    if disconnect:
        if existing:
            adb_run(adb, "reverse", "--remove", remote)
        return
    if existing is None:
        adb_run(adb, "reverse", "--no-rebind", remote, local)
    if reverse_target(adb_run(adb, "reverse", "--list"), remote) != local:
        raise SetupError("Could not verify the USB connection. Reconnect the cable and rerun this command.")


def open_camera(adb: str, url: str) -> bool:
    # Chrome supports camera access on localhost without a certificate.
    try:
        output = adb_run(adb, "shell", "am", "start", "-a", "android.intent.action.VIEW",
                         "-d", url, "-p", "com.android.chrome")
        # Activity Manager can report an error on stdout with exit code 0.
        return not any(word in output.lower() for word in ("error:", "exception", "unable to resolve"))
    except SetupError:
        return False  # forwarding still works; give the URL for manual opening


def tcp_port(value: str) -> int:
    try:
        port = int(value)
        if 1 <= port <= 65535:
            return port
    except ValueError:
        pass
    raise argparse.ArgumentTypeError("port must be an integer from 1 to 65535")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=tcp_port, default=8000, help="local vision service port (default: 8000)")
    parser.add_argument("--phone-port", type=tcp_port, help="phone localhost port (default: same as --port)")
    parser.add_argument("--adb", help="path to the adb executable")
    parser.add_argument("--no-open", action="store_true", help="set up USB without opening Chrome on the phone")
    parser.add_argument("--disconnect", action="store_true", help="remove this USB forwarding rule")
    args = parser.parse_args(argv)
    phone_port = args.phone_port or args.port
    try:
        adb = find_adb(args.adb)
        if adb_run(adb, "get-state") != "device":
            raise SetupError("The USB phone is not ready. Unlock it, reconnect the cable, and try again.")
        if not args.disconnect:
            check_service(args.port)
        configure_reverse(adb, args.port, phone_port, args.disconnect)
        if args.disconnect:
            print(f"USB forwarding removed for phone port {phone_port}. Stop the camera on the phone.")
            return 0
        url = f"http://localhost:{phone_port}/camera?transport=usb"
        print(f"USB forwarding ready: phone localhost:{phone_port} -> computer localhost:{args.port}.")
        opened = not args.no_open and open_camera(adb, url)
        print("Chrome opened on the phone." if opened else f"Open this address in Chrome on the phone: {url}")
        print("Stop any old network camera tab, tap Start camera on the USB page, and allow camera access.")
        print(f"On the computer, watch http://localhost:{args.port}/live (use the local address, not the tunnel).")
        print("Keep the phone's camera page visible. If you unplug/replug the cable, rerun this command.")
        print("Camera video and local detection use USB. Gemini and cloud dashboards still need Internet.")
        return 0
    except SetupError as exc:
        print(f"USB camera setup: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
