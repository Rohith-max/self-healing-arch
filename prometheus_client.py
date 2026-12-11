import json

import requests

from config import DEPLOYMENT_NAME, NAMESPACE, PROMETHEUS_URL


def query_prometheus(query, prometheus_url=PROMETHEUS_URL):
    """Execute a PromQL query and return the result."""
    response = requests.get(
        f"{prometheus_url.rstrip('/')}/api/v1/query",
        params={"query": query},
        timeout=10
    )
    response.raise_for_status()
    payload = response.json()
    if payload.get("status") != "success":
        raise RuntimeError(f"Prometheus query failed: {payload}")
    result = payload.get("data", {}).get("result", [])
    if not result:
        return None
    return float(result[0]["value"][1])


def _pod_selector(namespace, deployment_name):
    pod_prefix = deployment_name.replace("\\", "\\\\").replace(".", "\\.")
    return (
        f"namespace={json.dumps(namespace)},"
        f"pod=~{json.dumps(pod_prefix + '-.*')}"
    )


def get_cpu_utilization(
    namespace=NAMESPACE,
    deployment_name=DEPLOYMENT_NAME,
    prometheus_url=PROMETHEUS_URL
):
    """Get CPU utilization percentage across all cpu-demo-app pods."""
    selector = _pod_selector(namespace, deployment_name)
    query = f"""
100 *
sum(
  rate(
    container_cpu_usage_seconds_total{{
      {selector},
      container!="POD"
    }}[1m]
  )
)
/
sum(
  kube_pod_container_resource_limits{{
    namespace="{NAMESPACE}",
    pod=~"cpu-demo-app-.*",
    resource="cpu",
    container!=""
  }}
)
"""
    return query_prometheus(query, prometheus_url)


def get_memory_utilization(
    namespace=NAMESPACE,
    deployment_name=DEPLOYMENT_NAME,
    prometheus_url=PROMETHEUS_URL
):
    """Get memory utilization percentage across all cpu-demo-app pods."""
    selector = _pod_selector(namespace, deployment_name)
    query = f"""
100 *
sum(
  container_memory_working_set_bytes{{
    {selector},
    container!="POD"
  }}
)
/
sum(
  kube_pod_container_resource_limits{{
    {selector},
    resource="memory",
    container!=""
  }}
)
"""
    return query_prometheus(query, prometheus_url)


def get_network_rx_bytes(
    namespace=NAMESPACE,
    deployment_name=DEPLOYMENT_NAME,
    prometheus_url=PROMETHEUS_URL
):
    """Get network receive bytes per second."""
    selector = _pod_selector(namespace, deployment_name)
    query = f"""
sum(
  rate(
    node_network_receive_bytes_total{{
      {selector},
      device!="lo"
    }}[1m]
  )
)
"""
    return query_prometheus(query, prometheus_url)


def get_network_tx_bytes(
    namespace=NAMESPACE,
    deployment_name=DEPLOYMENT_NAME,
    prometheus_url=PROMETHEUS_URL
):
    """Get network transmit bytes per second."""
    selector = _pod_selector(namespace, deployment_name)
    query = f"""
sum(
  rate(
    node_network_transmit_bytes_total{{
      {selector},
      device!="lo"
    }}[1m]
  )
)
"""
    return query_prometheus(query, prometheus_url)


def get_disk_read_bytes(
    namespace=NAMESPACE,
    deployment_name=DEPLOYMENT_NAME,
    prometheus_url=PROMETHEUS_URL
):
    """Get disk read bytes per second."""
    selector = _pod_selector(namespace, deployment_name)
    query = f"""
sum(
  rate(
    container_fs_reads_bytes_total{{
      {selector},
      container!="POD"
    }}[1m]
  )
)
"""
    return query_prometheus(query, prometheus_url)


def get_disk_write_bytes(
    namespace=NAMESPACE,
    deployment_name=DEPLOYMENT_NAME,
    prometheus_url=PROMETHEUS_URL
):
    """Get disk write bytes per second."""
    selector = _pod_selector(namespace, deployment_name)
    query = f"""
sum(
  rate(
    container_fs_writes_bytes_total{{
      {selector},
      container!="POD"
    }}[1m]
  )
)
"""
    return query_prometheus(query, prometheus_url)


def get_pod_restart_count(
    namespace=NAMESPACE,
    deployment_name=DEPLOYMENT_NAME,
    prometheus_url=PROMETHEUS_URL
):
    """Get total pod restart count."""
    selector = _pod_selector(namespace, deployment_name)
    query = f"""
sum(
  kube_pod_container_status_restarts_total{{
    {selector}
  }}
)
"""
    result = query_prometheus(query, prometheus_url)
    return int(result) if result is not None else None


def get_pod_count(
    namespace=NAMESPACE,
    deployment_name=DEPLOYMENT_NAME,
    prometheus_url=PROMETHEUS_URL
):
    """Get number of running pods."""
    pod_prefix = deployment_name.replace("\\", "\\\\").replace(".", "\\.")
    query = f"""
count(
  kube_pod_status_phase{{
    namespace={json.dumps(namespace)},
    phase="Running",
    pod=~{json.dumps(pod_prefix + '-.*')}
  }}
)
"""
    result = query_prometheus(query, prometheus_url)
    return int(result) if result is not None else None


def get_gpu_utilization(
    namespace=NAMESPACE,
    deployment_name=DEPLOYMENT_NAME,
    prometheus_url=PROMETHEUS_URL
):
    """Get GPU utilization if available (via DCGM). Returns None if not available."""
    selector = _pod_selector(namespace, deployment_name)
    query = f"""
avg(
  DCGM_FI_DEV_GPU_UTIL{{
    {selector}
  }}
)
"""
    return query_prometheus(query, prometheus_url)


def get_all_metrics(
    namespace=NAMESPACE,
    deployment_name=DEPLOYMENT_NAME,
    prometheus_url=PROMETHEUS_URL
):
    """Collect all metrics at once for the AI agent."""
    return {
        "cpu_percent": get_cpu_utilization(namespace, deployment_name, prometheus_url),
        "memory_percent": get_memory_utilization(namespace, deployment_name, prometheus_url),
        "network_rx_bytes_per_sec": get_network_rx_bytes(namespace, deployment_name, prometheus_url),
        "network_tx_bytes_per_sec": get_network_tx_bytes(namespace, deployment_name, prometheus_url),
        "disk_read_bytes_per_sec": get_disk_read_bytes(namespace, deployment_name, prometheus_url),
        "disk_write_bytes_per_sec": get_disk_write_bytes(namespace, deployment_name, prometheus_url),
        "pod_restart_count": get_pod_restart_count(namespace, deployment_name, prometheus_url),
        "pod_count": get_pod_count(namespace, deployment_name, prometheus_url),
        "gpu_percent": get_gpu_utilization(namespace, deployment_name, prometheus_url),
    }