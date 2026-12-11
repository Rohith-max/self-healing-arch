import functools
import json
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from dashboard_api import (
    DashboardHandler,
    DashboardService,
    SettingsStore,
    validate_settings,
)


class DashboardSettingsTests(unittest.TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.store = SettingsStore(
            Path(self.temporary_directory.name) / "settings.json"
        )

    def tearDown(self):
        self.temporary_directory.cleanup()

    def test_partial_settings_update_is_validated_and_persisted(self):
        settings = self.store.update(
            {
                "namespace": "staging",
                "thresholds": {"cpuWarning": 65},
                "metricsVisibility": {"gpu_percent": False},
            }
        )

        self.assertEqual(settings["namespace"], "staging")
        self.assertEqual(settings["thresholds"]["cpuWarning"], 65)
        self.assertEqual(settings["thresholds"]["cpuCritical"], 90)
        self.assertFalse(settings["metricsVisibility"]["gpu_percent"])
        self.assertEqual(
            json.loads(self.store.path.read_text(encoding="utf-8"))["namespace"],
            "staging",
        )

    def test_settings_reject_invalid_bounds_and_unsafe_urls(self):
        for patch in (
            {"namespace": "prod;drop"},
            {"refreshIntervalSeconds": 1},
            {"prometheusUrl": "http://user:password@localhost:9090"},
            {"thresholds": {"cpuWarning": 95, "cpuCritical": 90}},
        ):
            with self.subTest(patch=patch):
                with self.assertRaises(ValueError):
                    self.store.update(patch)

    def test_partial_invalid_settings_do_not_overwrite_existing_file(self):
        original = self.store.update({"namespace": "prod"})

        with self.assertRaises(ValueError):
            self.store.update({"thresholds": {"memoryWarning": 95}})

        self.assertEqual(self.store.load(), original)

    def test_action_bounds_and_restart_confirmation_are_enforced(self):
        service = DashboardService(settings_store=self.store)

        with self.assertRaisesRegex(ValueError, "between 1 and 10"):
            service.run_action({"action": "scale", "replicas": 11})
        with self.assertRaisesRegex(ValueError, "explicit user confirmation"):
            service.run_action({"action": "restart"})


class DashboardApiSecurityTests(unittest.TestCase):
    def test_requests_require_the_session_token(self):
        temporary_directory = tempfile.TemporaryDirectory()
        service = DashboardService(
            settings_store=SettingsStore(
                Path(temporary_directory.name) / "settings.json"
            )
        )
        token = "test-session-token-" + ("a" * 48)
        handler = functools.partial(
            DashboardHandler, service=service, token=token
        )
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        server.daemon_threads = True
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        url = f"http://127.0.0.1:{server.server_address[1]}/api/settings"

        try:
            with self.assertRaises(HTTPError) as error:
                urlopen(url, timeout=3)
            self.assertEqual(error.exception.code, 401)

            request = Request(url, headers={"X-Dashboard-Token": token})
            with urlopen(request, timeout=3) as response:
                payload = json.loads(response.read().decode("utf-8"))
            self.assertEqual(payload["namespace"], "prod")
            self.assertNotIn("apiKey", payload)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=3)
            service.close()
            temporary_directory.cleanup()

    def test_settings_validation_rejects_unexpected_fields(self):
        with self.assertRaisesRegex(ValueError, "Unsupported settings"):
            validate_settings({"apiKey": "must-not-be-persisted"})


if __name__ == "__main__":
    unittest.main()
