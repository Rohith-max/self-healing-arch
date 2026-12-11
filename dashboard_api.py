"""Loopback-only API used by the Electron dashboard."""

import copy
import ipaddress
import json
import logging
import math
import os
import re
import subprocess
import sys
import threading
from collections import deque
from datetime import datetime, timezone
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

import requests

import config
from prometheus_client import get_all_metrics


ROOT_DIR = Path(__file__).resolve().parent
METRIC_KEYS = (
    "cpu_percent",
    "memory_percent",
    "network_rx_bytes_per_sec",
    "network_tx_bytes_per_sec",
    "disk_read_bytes_per_sec",
    "disk_write_bytes_per_sec",
    "pod_restart_count",
    "pod_count",
    "gpu_percent",
)
DEFAULT_SETTINGS = {
    "prometheusUrl": config.PROMETHEUS_URL.rstrip("/"),
    "namespace": config.NAMESPACE,
    "deploymentName": config.DEPLOYMENT_NAME,
    "refreshIntervalSeconds": 15,
    "agentCheckIntervalSeconds": config.CHECK_INTERVAL,
    "llmBaseUrl": config.BASE_URL,
    "llmModel": config.MODEL,
    "theme": "dark",
    "compactMode": False,
    "autoRefresh": True,
    "maxReplicas": 10,
    "maxCpuLimitCores": 2.0,
    "thresholds": {
        "cpuWarning": 70,
        "cpuCritical": 90,
        "memoryWarning": 75,
        "memoryCritical": 90,
        "restartCritical": 5,
    },
    "metricsVisibility": {key: True for key in METRIC_KEYS},
}
ALLOWED_SETTINGS = frozenset(DEFAULT_SETTINGS)
DNS_LABEL = re.compile(r"^[a-z0-9](?:[-a-z0-9]*[a-z0-9])?$")
THRESHOLD_KEYS = frozenset(DEFAULT_SETTINGS["thresholds"])


def _settings_path():
    override = os.environ.get("K8S_HEALING_SETTINGS_PATH")
    if override:
        return Path(override)
    if os.name == "nt" and os.environ.get("APPDATA"):
        root = Path(os.environ["APPDATA"])
    else:
        root = Path(
            os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config")
        )
    return root / "k8s-cpu-healing-agent" / "settings.json"


def _validate_url(value, name):
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{name} must be a non-empty URL.")
    parsed = urlparse(value.strip())
    if (
        parsed.scheme not in ("http", "https")
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError(
            f"{name} must use HTTP or HTTPS and must not contain credentials, "
            "a query, or a fragment."
        )
    try:
        parsed.port
    except ValueError as error:
        raise ValueError(f"{name} contains an invalid port.") from error
    return value.strip().rstrip("/")


def _validate_dns_name(value, name, maximum=253):
    if not isinstance(value, str) or not value or len(value) > maximum:
        raise ValueError(f"{name} must be a valid Kubernetes DNS name.")
    if any(not DNS_LABEL.fullmatch(label) for label in value.split(".")):
        raise ValueError(f"{name} must be a valid Kubernetes DNS name.")
    return value


def validate_settings(settings):
    if not isinstance(settings, dict):
        raise ValueError("Settings must be a JSON object.")
    unknown = set(settings) - ALLOWED_SETTINGS
    if unknown:
        raise ValueError("Unsupported settings: " + ", ".join(sorted(unknown)))

    result = copy.deepcopy(DEFAULT_SETTINGS)
    result.update(settings)
    result["prometheusUrl"] = _validate_url(
        result["prometheusUrl"], "Prometheus URL"
    )
    result["llmBaseUrl"] = _validate_url(result["llmBaseUrl"], "LLM base URL")
    result["namespace"] = _validate_dns_name(result["namespace"], "Namespace", 63)
    result["deploymentName"] = _validate_dns_name(
        result["deploymentName"], "Deployment name"
    )
    if not isinstance(result["llmModel"], str) or not result["llmModel"].strip():
        raise ValueError("LLM model must be a non-empty string.")
    if len(result["llmModel"]) > 128:
        raise ValueError("LLM model must be at most 128 characters.")
    result["llmModel"] = result["llmModel"].strip()

    integer_ranges = {
        "refreshIntervalSeconds": (5, 300),
        "agentCheckIntervalSeconds": (5, 3600),
        "maxReplicas": (1, 50),
    }
    for key, (minimum, maximum) in integer_ranges.items():
        value = result[key]
        if isinstance(value, bool) or not isinstance(value, int):
            raise ValueError(f"{key} must be an integer.")
        if not minimum <= value <= maximum:
            raise ValueError(f"{key} must be between {minimum} and {maximum}.")

    cpu_limit = result["maxCpuLimitCores"]
    if isinstance(cpu_limit, bool) or not isinstance(cpu_limit, (int, float)):
        raise ValueError("Maximum CPU limit must be a number.")
    if not math.isfinite(cpu_limit) or not 0.1 <= cpu_limit <= 64:
        raise ValueError("Maximum CPU limit must be between 0.1 and 64 cores.")
    result["maxCpuLimitCores"] = float(cpu_limit)

    if result["theme"] not in ("dark", "light", "system"):
        raise ValueError("Theme must be dark, light, or system.")
    for key in ("compactMode", "autoRefresh"):
        if not isinstance(result[key], bool):
            raise ValueError(f"{key} must be true or false.")

    thresholds = result["thresholds"]
    if not isinstance(thresholds, dict) or set(thresholds) != THRESHOLD_KEYS:
        raise ValueError("Threshold settings are incomplete or contain unknown keys.")
    for key, value in thresholds.items():
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError(f"{key} must be a number.")
        if not math.isfinite(value) or not 0 <= value <= 100:
            raise ValueError(f"{key} must be between 0 and 100.")
    if thresholds["cpuWarning"] >= thresholds["cpuCritical"]:
        raise ValueError("CPU warning threshold must be below its critical threshold.")
    if thresholds["memoryWarning"] >= thresholds["memoryCritical"]:
        raise ValueError(
            "Memory warning threshold must be below its critical threshold."
        )

    visibility = result["metricsVisibility"]
    if not isinstance(visibility, dict) or set(visibility) != set(METRIC_KEYS):
        raise ValueError("Metric visibility settings are incomplete or invalid.")
    if any(not isinstance(visible, bool) for visible in visibility.values()):
        raise ValueError("Metric visibility values must be true or false.")
    return result


class SettingsStore:
    def __init__(self, path=None):
        self.path = Path(path) if path else _settings_path()
        self._lock = threading.RLock()

    def load(self):
        with self._lock:
            if not self.path.exists():
                return copy.deepcopy(DEFAULT_SETTINGS)
            try:
                data = json.loads(self.path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError) as error:
                raise RuntimeError(f"Unable to read dashboard settings: {error}") from error
            return validate_settings(data)

    def update(self, patch):
        if not isinstance(patch, dict):
            raise ValueError("Settings must be a JSON object.")
        with self._lock:
            current = self.load()
            unknown = set(patch) - ALLOWED_SETTINGS
            if unknown:
                raise ValueError("Unsupported settings: " + ", ".join(sorted(unknown)))
            merged = copy.deepcopy(current)
            for key, value in patch.items():
                if key in ("thresholds", "metricsVisibility"):
                    if not isinstance(value, dict):
                        raise ValueError(f"{key} must be a JSON object.")
                    merged[key].update(value)
                else:
                    merged[key] = value
            validated = validate_settings(merged)
            self.path.parent.mkdir(parents=True, exist_ok=True)
            temporary = self.path.with_name(
                f"{self.path.name}.{os.getpid()}.tmp"
            )
            try:
                temporary.write_text(
                    json.dumps(validated, indent=2) + "\n", encoding="utf-8"
                )
                os.replace(temporary, self.path)
            except OSError as error:
                temporary.unlink(missing_ok=True)
                raise RuntimeError(f"Unable to save dashboard settings: {error}") from error
            return validated


class AgentManager:
    def __init__(self, agent_path=None):
        self.agent_path = Path(agent_path or ROOT_DIR / "agent.py")
        self._process = None
        self._started_at = None
        self._logs = deque(maxlen=500)
        self._lock = threading.RLock()

    def _read_output(self, process):
        if process.stdout is None:
            return
        for line in process.stdout:
            with self._lock:
                self._logs.append(
                    {
                        "timestamp": datetime.now(timezone.utc).isoformat(),
                        "message": line.rstrip("\r\n"),
                    }
                )

    def start(self, settings):
        api_key = os.environ.get("GROQ_API_KEY") or config.API_KEY
        if not api_key:
            raise ValueError(
                "Configure a Groq API key in Settings before starting the AI agent."
            )
        with self._lock:
            if self._process is not None and self._process.poll() is None:
                raise ValueError("The AI agent is already running.")
            environment = os.environ.copy()
            environment.update(
                {
                    "PROMETHEUS_URL": settings["prometheusUrl"],
                    "K8S_NAMESPACE": settings["namespace"],
                    "K8S_DEPLOYMENT_NAME": settings["deploymentName"],
                    "CHECK_INTERVAL": str(settings["agentCheckIntervalSeconds"]),
                    "LLM_BASE_URL": settings["llmBaseUrl"],
                    "LLM_MODEL": settings["llmModel"],
                    "GROQ_API_KEY": api_key,
                    "PYTHONUNBUFFERED": "1",
                }
            )
            flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            try:
                self._process = subprocess.Popen(
                    [sys.executable, "-u", str(self.agent_path)],
                    cwd=str(ROOT_DIR),
                    env=environment,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    bufsize=1,
                    creationflags=flags,
                )
            except OSError as error:
                self._process = None
                raise RuntimeError(f"Unable to start the AI agent: {error}") from error
            self._started_at = datetime.now(timezone.utc).isoformat()
            self._logs.clear()
            threading.Thread(
                target=self._read_output,
                args=(self._process,),
                name="agent-output-reader",
                daemon=True,
            ).start()
            return self.status()

    def stop(self):
        with self._lock:
            process = self._process
        if process is None or process.poll() is not None:
            raise ValueError("The AI agent is not running.")
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=5)
        return self.status()

    def status(self):
        with self._lock:
            process = self._process
            running = process is not None and process.poll() is None
            return {
                "running": running,
                "pid": process.pid if running else None,
                "startedAt": self._started_at,
                "exitCode": process.returncode if process is not None and not running else None,
                "apiKeyConfigured": bool(
                    os.environ.get("GROQ_API_KEY") or config.API_KEY
                ),
                "logs": list(self._logs)[-120:],
            }

    def close(self):
        with self._lock:
            process = self._process
        if process is not None and process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)


class DashboardService:
    def __init__(self, settings_store=None, agent_manager=None):
        self.settings_store = settings_store or SettingsStore()
        self.agent_manager = agent_manager or AgentManager()
        self._history = deque(maxlen=240)
        self._events = deque(maxlen=200)
        self._lock = threading.RLock()

    def get_settings(self):
        settings = self.settings_store.load()
        settings["apiKeyConfigured"] = bool(
            os.environ.get("GROQ_API_KEY") or config.API_KEY
        )
        return settings

    def update_settings(self, patch):
        return self.settings_store.update(patch)

    def set_api_key(self, value):
        if not isinstance(value, str):
            raise ValueError("API key must be a string.")
        if len(value) > 4096:
            raise ValueError("API key is too long.")
        value = value.strip()
        if value:
            os.environ["GROQ_API_KEY"] = value
        else:
            os.environ.pop("GROQ_API_KEY", None)
            config.API_KEY = ""
        return {"apiKeyConfigured": bool(value)}

    def get_metrics(self):
        settings = self.settings_store.load()
        metrics = get_all_metrics(
            namespace=settings["namespace"],
            deployment_name=settings["deploymentName"],
            prometheus_url=settings["prometheusUrl"],
        )
        sample = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "metrics": metrics,
        }
        with self._lock:
            self._history.append(sample)
            history = list(self._history)
        return {"current": sample, "history": history}

    def get_workload(self):
        settings = self.settings_store.load()
        from kubernetes import client as kube_client
        from k8s_controller import apps

        deployment = apps.read_namespaced_deployment(
            settings["deploymentName"], settings["namespace"]
        )
        selector = deployment.spec.selector.match_labels or {
            "app": settings["deploymentName"]
        }
        label_selector = ",".join(
            f"{key}={value}" for key, value in selector.items()
        )
        pods = kube_client.CoreV1Api().list_namespaced_pod(
            settings["namespace"], label_selector=label_selector
        )
        container = deployment.spec.template.spec.containers[0]
        cpu_limit = (container.resources.limits or {}).get("cpu")
        pod_items = []
        for pod in pods.items:
            statuses = pod.status.container_statuses or []
            pod_items.append(
                {
                    "name": pod.metadata.name,
                    "phase": pod.status.phase or "Unknown",
                    "ready": sum(1 for status in statuses if status.ready),
                    "containers": len(statuses),
                    "restarts": sum(status.restart_count for status in statuses),
                    "startedAt": (
                        pod.status.start_time.isoformat()
                        if pod.status.start_time
                        else None
                    ),
                }
            )
        status = deployment.status
        return {
            "name": deployment.metadata.name,
            "namespace": deployment.metadata.namespace,
            "desiredReplicas": deployment.spec.replicas or 0,
            "readyReplicas": status.ready_replicas or 0,
            "availableReplicas": status.available_replicas or 0,
            "updatedReplicas": status.updated_replicas or 0,
            "cpuLimit": cpu_limit,
            "memoryLimit": (container.resources.limits or {}).get("memory"),
            "pods": pod_items,
        }

    def get_status(self):
        settings = self.settings_store.load()
        prometheus = {
            "connected": False,
            "url": settings["prometheusUrl"],
            "error": None,
        }
        try:
            response = requests.get(
                settings["prometheusUrl"] + "/-/healthy", timeout=3
            )
            response.raise_for_status()
            prometheus["connected"] = True
        except requests.RequestException as error:
            prometheus["error"] = str(error)

        try:
            workload = self.get_workload()
            kubernetes = {
                "connected": True,
                "namespace": workload["namespace"],
                "deployment": workload["name"],
                "readyReplicas": workload["readyReplicas"],
                "desiredReplicas": workload["desiredReplicas"],
                "error": None,
            }
        except Exception as error:
            logging.exception("Unable to read Kubernetes workload status")
            kubernetes = {
                "connected": False,
                "namespace": settings["namespace"],
                "deployment": settings["deploymentName"],
                "readyReplicas": None,
                "desiredReplicas": None,
                "error": str(error),
            }

        return {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "prometheus": prometheus,
            "kubernetes": kubernetes,
            "agent": self.agent_manager.status(),
        }

    def run_action(self, request):
        if not isinstance(request, dict):
            raise ValueError("Action request must be a JSON object.")
        action = request.get("action")
        settings = self.settings_store.load()
        namespace = settings["namespace"]
        deployment = settings["deploymentName"]
        if action == "scale":
            replicas = request.get("replicas")
            if isinstance(replicas, bool) or not isinstance(replicas, int):
                raise ValueError("Replica count must be an integer.")
            if not 1 <= replicas <= settings["maxReplicas"]:
                raise ValueError(
                    f"Replica count must be between 1 and {settings['maxReplicas']}."
                )
            from k8s_controller import scale_deployment

            scale_deployment(replicas, namespace, deployment)
            message = f"Scaled {deployment} to {replicas} replicas."
        elif action == "increase_cpu_limit":
            from k8s_controller import get_cpu_limit, increase_cpu_limit

            current = get_cpu_limit(namespace, deployment)
            if current + 0.2 > settings["maxCpuLimitCores"]:
                raise ValueError(
                    "Increasing the CPU limit would exceed the configured maximum."
                )
            increase_cpu_limit(
                settings["maxCpuLimitCores"], namespace, deployment
            )
            message = f"Increased the CPU limit for {deployment}."
        elif action == "restart":
            if request.get("confirmed") is not True:
                raise ValueError("Restart requires explicit user confirmation.")
            from k8s_controller import restart_deployment

            restart_deployment(namespace, deployment)
            message = f"Triggered a rolling restart for {deployment}."
        else:
            raise ValueError("Unsupported action.")
        event = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "message": message,
            "type": "action",
        }
        with self._lock:
            self._events.append(event)
        return {"success": True, "message": message}

    def get_events(self):
        with self._lock:
            return list(reversed(self._events))

    def get_agent(self):
        return self.agent_manager.status()

    def control_agent(self, request):
        if not isinstance(request, dict):
            raise ValueError("Agent command must be a JSON object.")
        settings = self.settings_store.load()
        action = request.get("action")
        if action == "start":
            return self.agent_manager.start(settings)
        if action == "stop":
            return self.agent_manager.stop()
        raise ValueError("Agent action must be start or stop.")

    def close(self):
        self.agent_manager.close()


class DashboardHandler(BaseHTTPRequestHandler):
    server_version = "K8sHealingDashboard/1.0"

    def __init__(self, *args, service, token, **kwargs):
        self.service = service
        self.token = token
        super().__init__(*args, **kwargs)

    def log_message(self, format_string, *args):
        logging.info("%s - %s", self.client_address[0], format_string % args)

    def _origin_allowed(self):
        origin = self.headers.get("Origin")
        return origin is None or origin in (
            "null",
            "http://127.0.0.1:5173",
            "http://localhost:5173",
        )

    def _request_is_local(self):
        try:
            if not ipaddress.ip_address(self.client_address[0]).is_loopback:
                return False
        except ValueError:
            return False
        port = self.server.server_address[1]
        return self.headers.get("Host", "").lower() in (
            f"127.0.0.1:{port}",
            f"localhost:{port}",
        )

    def _authorized(self):
        return (
            self._request_is_local()
            and self._origin_allowed()
            and self.headers.get("X-Dashboard-Token") == self.token
        )

    def _send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        origin = self.headers.get("Origin")
        if origin is not None and self._origin_allowed():
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header(
            "Access-Control-Allow-Headers", "Content-Type, X-Dashboard-Token"
        )
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS")
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError as error:
            raise ValueError("Invalid request body length.") from error
        if length < 0 or length > 65536:
            raise ValueError("Request body must be smaller than 64 KB.")
        if length == 0:
            return {}
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise ValueError("Request body must contain valid JSON.") from error
        if not isinstance(body, dict):
            raise ValueError("Request body must be a JSON object.")
        return body

    def _dispatch(self, method):
        if not self._request_is_local() or not self._origin_allowed():
            self._send_json(403, {"error": "Local dashboard access only."})
            return
        if method != "OPTIONS" and not self._authorized():
            self._send_json(401, {"error": "Dashboard session token is invalid."})
            return
        if method == "OPTIONS":
            self.send_response(204)
            self.send_header("Content-Length", "0")
            origin = self.headers.get("Origin")
            if origin is not None:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
            self.send_header(
                "Access-Control-Allow-Headers", "Content-Type, X-Dashboard-Token"
            )
            self.send_header(
                "Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS"
            )
            self.end_headers()
            return

        path = urlparse(self.path).path
        try:
            if method == "GET" and path == "/api/settings":
                result = self.service.get_settings()
            elif method == "PUT" and path == "/api/settings":
                result = self.service.update_settings(self._read_json())
            elif method == "GET" and path == "/api/status":
                result = self.service.get_status()
            elif method == "GET" and path == "/api/metrics":
                result = self.service.get_metrics()
            elif method == "GET" and path == "/api/workload":
                result = self.service.get_workload()
            elif method == "GET" and path == "/api/agent":
                result = self.service.get_agent()
            elif method == "POST" and path == "/api/agent":
                result = self.service.control_agent(self._read_json())
            elif method == "POST" and path == "/api/credentials":
                body = self._read_json()
                if "apiKey" not in body:
                    raise ValueError("API key field is required.")
                result = self.service.set_api_key(body["apiKey"])
            elif method == "POST" and path == "/api/actions":
                result = self.service.run_action(self._read_json())
            elif method == "GET" and path == "/api/events":
                result = self.service.get_events()
            else:
                self._send_json(404, {"error": "Endpoint not found."})
                return
            self._send_json(200, result)
        except ValueError as error:
            self._send_json(400, {"error": str(error)})
        except Exception as error:
            logging.exception("Dashboard API request failed")
            self._send_json(500, {"error": str(error)})

    def do_GET(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    def do_PUT(self):
        self._dispatch("PUT")

    def do_OPTIONS(self):
        self._dispatch("OPTIONS")


def serve():
    token = os.environ.get("DASHBOARD_API_TOKEN", "")
    if len(token) < 32:
        raise RuntimeError("DASHBOARD_API_TOKEN must contain at least 32 characters.")
    try:
        port = int(os.environ.get("DASHBOARD_API_PORT", "0"))
    except ValueError as error:
        raise RuntimeError("DASHBOARD_API_PORT must be an integer.") from error
    if not 0 <= port <= 65535:
        raise RuntimeError("DASHBOARD_API_PORT must be between 0 and 65535.")

    service = DashboardService()
    handler = partial(DashboardHandler, service=service, token=token)
    server = ThreadingHTTPServer(("127.0.0.1", port), handler)
    server.daemon_threads = True
    print(f"DASHBOARD_API_READY={server.server_address[1]}", flush=True)
    try:
        server.serve_forever()
    finally:
        service.close()
        server.server_close()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    serve()
