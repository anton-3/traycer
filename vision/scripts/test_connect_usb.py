"""USB setup failure/retry checks; no phone, network, or live observations are used.

    python3 vision/scripts/test_connect_usb.py
"""
import contextlib
import io
import subprocess
import unittest
from unittest.mock import patch

import connect_usb as usb


class UsbSetupTests(unittest.TestCase):
    def test_adb_always_uses_local_usb_transport(self):
        with patch.dict(usb.os.environ, {"ANDROID_SERIAL": "192.168.1.2:5555", "ADB_SERVER_SOCKET": "tcp:remote:5037"}), \
                patch.object(usb.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, "device\n", "")) as run:
            self.assertEqual(usb.adb_run("adb", "get-state"), "device")
            args, kwargs = run.call_args
            self.assertEqual(args[0], ["adb", "-H", "localhost", "-P", "5037", "-d", "get-state"])
            self.assertNotIn("ANDROID_SERIAL", kwargs["env"])
            self.assertNotIn("ADB_SERVER_SOCKET", kwargs["env"])
            self.assertLessEqual(kwargs["timeout"], 15)

    def test_unavailable_phone_has_actionable_errors(self):
        for output, hint in [("error: device unauthorized", "Allow USB debugging"),
                             ("error: no devices found", "USB data cable"),
                             ("error: more than one device/emulator", "just one Android"),
                             ("error: device offline", "USB debugging")]:
            with self.subTest(output=output), patch.object(usb.subprocess, "run",
                    return_value=subprocess.CompletedProcess([], 1, "", output)):
                with self.assertRaisesRegex(usb.SetupError, hint):
                    usb.adb_run("adb", "get-state")

    def test_timeout_does_not_hang_demo(self):
        with patch.object(usb.subprocess, "run", side_effect=subprocess.TimeoutExpired("adb", 15)):
            with self.assertRaisesRegex(usb.SetupError, "timed out"):
                usb.adb_run("adb", "get-state")

    def test_health_uses_loopback_and_requires_push(self):
        with patch.object(usb, "build_opener") as factory:
            factory.return_value.open.return_value.__enter__.return_value = io.StringIO('{"ok": true, "source": "push"}')
            usb.check_service(8010)
            factory.return_value.open.assert_called_once_with("http://127.0.0.1:8010/health", timeout=5)
        for payload in ('{"ok":true,"source":"file"}', '{"ok":true}', '[]', '<html>not Traycer</html>'):
            with self.subTest(payload=payload), patch.object(usb, "build_opener") as factory:
                factory.return_value.open.return_value.__enter__.return_value = io.StringIO(payload)
                with self.assertRaises(usb.SetupError):
                    usb.check_service(8000)
        with patch.object(usb, "build_opener") as factory:
            factory.return_value.open.side_effect = OSError("offline")
            with self.assertRaisesRegex(usb.SetupError, "Start the vision service"):
                usb.check_service(8000)

    def test_forward_creation_and_repeated_setup(self):
        listing = "UsbFfs tcp:9000 tcp:8010\n"
        with patch.object(usb, "adb_run", side_effect=["", "", listing]) as run:
            usb.configure_reverse("adb", 8010, 9000)
            self.assertEqual(run.call_args_list[1].args, ("adb", "reverse", "--no-rebind", "tcp:9000", "tcp:8010"))
        with patch.object(usb, "adb_run", return_value=listing) as run:
            usb.configure_reverse("adb", 8010, 9000)
            self.assertTrue(all(call.args[2] == "--list" for call in run.call_args_list), "rerun reuses the mapping")

    def test_collision_never_overwrites_another_mapping(self):
        for disconnect in (False, True):
            with self.subTest(disconnect=disconnect), patch.object(usb, "adb_run", return_value="UsbFfs tcp:8000 tcp:9999") as run:
                with self.assertRaisesRegex(usb.SetupError, "--phone-port"):
                    usb.configure_reverse("adb", 8000, 8000, disconnect)
                self.assertEqual(run.call_count, 1)

    def test_failed_verification_is_not_reported_as_ready(self):
        with patch.object(usb, "adb_run", return_value=""):
            with self.assertRaisesRegex(usb.SetupError, "Could not verify"):
                usb.configure_reverse("adb", 8000, 8000)

    def test_disconnect_removes_only_this_mapping(self):
        with patch.object(usb, "adb_run", side_effect=["UsbFfs tcp:8000 tcp:8000", ""]) as run:
            usb.configure_reverse("adb", 8000, 8000, disconnect=True)
            self.assertEqual(run.call_args.args, ("adb", "reverse", "--remove", "tcp:8000"))

    def test_browser_launch_detects_zero_exit_error(self):
        with patch.object(usb.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, "Starting: Intent", "Error: unable to resolve Intent")):
            self.assertFalse(usb.open_camera("adb", "http://localhost:8000/camera?transport=usb"))
        with patch.object(usb, "adb_run", return_value="Starting: Intent"):
            self.assertTrue(usb.open_camera("adb", "http://localhost:8000/camera?transport=usb"))

    def test_cli_preflight_failure_never_creates_a_forward(self):
        with patch.object(usb, "find_adb", return_value="adb"), patch.object(usb, "adb_run", return_value="device"), \
                patch.object(usb, "check_service", side_effect=usb.SetupError("service offline")), \
                patch.object(usb, "configure_reverse") as configure, contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(usb.main([]), 1)
            configure.assert_not_called()

    def test_cli_manual_open_and_disconnect(self):
        with patch.object(usb, "find_adb", return_value="adb"), patch.object(usb, "adb_run", return_value="device"), \
                patch.object(usb, "check_service") as check, patch.object(usb, "configure_reverse") as configure, \
                patch.object(usb, "open_camera") as open_camera, contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(usb.main(["--port", "8010", "--phone-port", "9000", "--no-open"]), 0)
            self.assertIn("http://localhost:9000/camera?transport=usb", out.getvalue())
            self.assertIn("http://localhost:8010/live", out.getvalue())
            open_camera.assert_not_called()
            configure.assert_called_with("adb", 8010, 9000, False)
            check.reset_mock()
            self.assertEqual(usb.main(["--disconnect"]), 0)
            check.assert_not_called()
            configure.assert_called_with("adb", 8000, 8000, True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
