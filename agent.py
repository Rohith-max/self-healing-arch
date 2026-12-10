import time
from pathlib import Path

from config import CHECK_INTERVAL

from llm_client import ask_llm

from prometheus_client import (
    get_all_metrics
)

from k8s_controller import (
    get_replicas,
    scale_deployment,
    increase_cpu_limit,
    get_cpu_limit,
    restart_deployment
)
from decision import parse_action

# Prevent repeated actions
LAST_ACTION = None

with open(
    Path(__file__).parent / "prompts" / "cpu_healing_prompt.txt",
    encoding="utf-8"
) as f:

    PROMPT = f.read()


def format_bytes(bytes_per_sec):
    """Format bytes per second to human readable format."""
    if bytes_per_sec is None:
        return "N/A"
    if bytes_per_sec >= 1024 * 1024 * 1024:
        return f"{bytes_per_sec / (1024 * 1024 * 1024):.2f} GB/s"
    elif bytes_per_sec >= 1024 * 1024:
        return f"{bytes_per_sec / (1024 * 1024):.2f} MB/s"
    elif bytes_per_sec >= 1024:
        return f"{bytes_per_sec / 1024:.2f} KB/s"
    else:
        return f"{bytes_per_sec:.2f} B/s"


def format_percent(value):
    return f"{value:.2f}%" if value is not None else "N/A"


def controller():

    global LAST_ACTION

    print(
        "\n[INFO] AI Multi-Metric Healing Controller Started\n"
    )

    while True:

        try:

            print(
                "\n================================================"
            )

            print(
                "[METRICS] Checking Deployment Health (Multi-Metric)"
            )

            print(
                "================================================"
            )

            # Get all metrics
            metrics = get_all_metrics()
            required_metrics = ("cpu_percent", "memory_percent", "pod_restart_count")
            unavailable = [
                name for name in required_metrics if metrics[name] is None
            ]
            if unavailable:
                raise RuntimeError(
                    "Required Prometheus metrics unavailable: "
                    + ", ".join(unavailable)
                )
            replicas = get_replicas()
            cpu_limit = get_cpu_limit()

            print(
                f"\n🔥 CPU Utilization        : {format_percent(metrics['cpu_percent'])}"
            )
            print(
                f"[AI] Memory Utilization     : {format_percent(metrics['memory_percent'])}"
            )
            if metrics['gpu_percent'] is not None:
                print(
                    f"⚡ GPU Utilization        : {format_percent(metrics['gpu_percent'])}"
                )
            print(
                f"📥 Network RX             : {format_bytes(metrics['network_rx_bytes_per_sec'])}"
            )
            print(
                f"📤 Network TX             : {format_bytes(metrics['network_tx_bytes_per_sec'])}"
            )
            print(
                f"💾 Disk Read              : {format_bytes(metrics['disk_read_bytes_per_sec'])}"
            )
            print(
                f"💾 Disk Write             : {format_bytes(metrics['disk_write_bytes_per_sec'])}"
            )
            print(
                f"🔄 Pod Restarts           : {metrics['pod_restart_count']}"
            )
            print(
                f"📦 Pod Count              : {metrics['pod_count']}"
            )
            print(
                f"📦 Replicas               : {replicas}"
            )
            print(
                f"⚙️  CPU Limit (per pod)     : {cpu_limit:.3f} cores"
            )
            print(
                f"📝 Last Action            : {LAST_ACTION}"
            )

            # Build comprehensive prompt with all metrics
            gpu_info = format_percent(metrics['gpu_percent'])

            prompt = f"""
Deployment Name: cpu-demo-app
Namespace: prod

=== METRICS ===
CPU Utilization: {format_percent(metrics['cpu_percent'])}
Memory Utilization: {format_percent(metrics['memory_percent'])}
GPU Utilization: {gpu_info}
Network RX: {format_bytes(metrics['network_rx_bytes_per_sec'])}
Network TX: {format_bytes(metrics['network_tx_bytes_per_sec'])}
Disk Read: {format_bytes(metrics['disk_read_bytes_per_sec'])}
Disk Write: {format_bytes(metrics['disk_write_bytes_per_sec'])}
Pod Restart Count: {metrics['pod_restart_count'] if metrics['pod_restart_count'] is not None else 'N/A'}
Pod Count: {metrics['pod_count'] if metrics['pod_count'] is not None else 'N/A'}
Current Replicas: {replicas}
CPU Limit per Pod: {cpu_limit:.3f} cores

{PROMPT}
"""

            print(
                "\n[AI] Consulting AI..."
            )

            decision = ask_llm(
                prompt
            )

            print(
                "\n🤖 AI Decision"
            )

            print(
                "--------------------------------"
            )

            print(
                decision
            )

            print(
                "--------------------------------"
            )

            action = parse_action(decision)

            if action == "SCALE_DEPLOYMENT":
                if LAST_ACTION == "SCALE_DEPLOYMENT":

                    print(
                        "\n⏭️  Deployment already scaled recently"
                    )

                else:

                    print(
                        "\n[INFO] Scaling deployment..."
                    )

                    scale_deployment(
                        replicas + 1
                    )

                    LAST_ACTION = "SCALE_DEPLOYMENT"

            elif action == "INCREASE_CPU_LIMIT":
                if LAST_ACTION == "INCREASE_CPU_LIMIT":

                    print(
                        "\n⏭️  CPU limit already increased recently"
                    )

                else:

                    print(
                        "\n🔥 Increasing CPU limit..."
                    )

                    increase_cpu_limit()

                    LAST_ACTION = "INCREASE_CPU_LIMIT"

            elif action == "RESTART_DEPLOYMENT":
                if LAST_ACTION == "RESTART_DEPLOYMENT":

                    print(
                        "\n⏭️  Deployment already restarted recently"
                    )

                else:

                    print(
                        "\n🔄 Restarting deployment..."
                    )

                    restart_deployment()

                    LAST_ACTION = "RESTART_DEPLOYMENT"

            else:

                LAST_ACTION = None

                print(
                    "\n✅ Cluster healthy - no action needed"
                )

        except Exception as e:

            print(
                f"\n❌ Error: {e}"
            )

        print(
            f"\n⏳ Waiting {CHECK_INTERVAL} seconds..."
        )

        time.sleep(
            CHECK_INTERVAL
        )


if __name__ == "__main__":
    controller()