import requests

from config import PROMETHEUS_URL, NAMESPACE


def query_prometheus(query):
    """Execute a PromQL query and return the result."""
    response = requests.get(
        f"{PROMETHEUS_URL}/api/v1/query",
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


def get_cpu_utilization():
    """Get CPU utilization percentage across all cpu-demo-app pods."""
    query = f"""
100 *
avg(
  rate(
    container_cpu_usage_seconds_total{{
      namespace="{NAMESPACE}",
      pod=~"cpu-demo-app-.*",
      container!="POD"
    }}[1m]
  )
)
/
avg(
  kube_pod_container_resource_limits{{
    namespace="{NAMESPACE}",
    pod=~"cpu-demo-app-.*",
    resource="cpu"
  }}
)
"""
    return query_prometheus(query)


def get_memory_utilization():
    """Get memory utilization percentage across all cpu-demo-app pods."""
    query = f"""
100 *
avg(
  container_memory_working_set_bytes{{
    namespace="{NAMESPACE}",
    pod=~"cpu-demo-app-.*",
    container!="POD"
  }}
)
/
avg(
  kube_pod_container_resource_limits{{
    namespace="{NAMESPACE}",
    pod=~"cpu-demo-app-.*",
    resource="memory"
  }}
)
"""
    return query_prometheus(query)


def get_network_rx_bytes():
    """Get network receive bytes per second."""
    query = f"""
sum(
  rate(
    container_network_receive_bytes_total{{
      namespace="{NAMESPACE}",
      pod=~"cpu-demo-app-.*",
      container!="POD"
    }}[1m]
  )
)
"""
    return query_prometheus(query)


def get_network_tx_bytes():
    """Get network transmit bytes per second."""
    query = f"""
sum(
  rate(
    container_network_transmit_bytes_total{{
      namespace="{NAMESPACE}",
      pod=~"cpu-demo-app-.*",
      container!="POD"
    }}[1m]
  )
)
"""
    return query_prometheus(query)


def get_disk_read_bytes():
    """Get disk read bytes per second."""
    query = f"""
sum(
  rate(
    container_fs_reads_bytes_total{{
      namespace="{NAMESPACE}",
      pod=~"cpu-demo-app-.*",
      container!="POD"
    }}[1m]
  )
)
"""
    return query_prometheus(query)


def get_disk_write_bytes():
    """Get disk write bytes per second."""
    query = f"""
sum(
  rate(
    container_fs_writes_bytes_total{{
      namespace="{NAMESPACE}",
      pod=~"cpu-demo-app-.*",
      container!="POD"
    }}[1m]
  )
)
"""
    return query_prometheus(query)


def get_pod_restart_count():
    """Get total pod restart count."""
    query = f"""
sum(
  kube_pod_container_status_restarts_total{{
    namespace="{NAMESPACE}",
    pod=~"cpu-demo-app-.*"
  }}
)
"""
    result = query_prometheus(query)
    return int(result) if result is not None else None


def get_pod_count():
    """Get number of running pods."""
    query = f"""
count(
  kube_pod_status_phase{{
    namespace="{NAMESPACE}",
    phase="Running",
    pod=~"cpu-demo-app-.*"
  }}
)
"""
    result = query_prometheus(query)
    return int(result) if result is not None else None


def get_gpu_utilization():
    """Get GPU utilization if available (via DCGM). Returns None if not available."""
    query = f"""
avg(
  DCGM_FI_DEV_GPU_UTIL{{
    namespace="{NAMESPACE}",
    pod=~"cpu-demo-app-.*"
  }}
)
"""
    return query_prometheus(query)


def get_all_metrics():
    """Collect all metrics at once for the AI agent."""
    return {
        "cpu_percent": get_cpu_utilization(),
        "memory_percent": get_memory_utilization(),
        "network_rx_bytes_per_sec": get_network_rx_bytes(),
        "network_tx_bytes_per_sec": get_network_tx_bytes(),
        "disk_read_bytes_per_sec": get_disk_read_bytes(),
        "disk_write_bytes_per_sec": get_disk_write_bytes(),
        "pod_restart_count": get_pod_restart_count(),
        "pod_count": get_pod_count(),
        "gpu_percent": get_gpu_utilization(),
    }