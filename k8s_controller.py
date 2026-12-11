from kubernetes import client
from kubernetes import config

from config import (
    DEPLOYMENT_NAME,
    NAMESPACE
)

try:
    config.load_incluster_config()
except config.ConfigException:
    config.load_kube_config()

apps = client.AppsV1Api()


def get_replicas(namespace=NAMESPACE, deployment_name=DEPLOYMENT_NAME):

    deployment = apps.read_namespaced_deployment(
        deployment_name,
        namespace
    )

    return deployment.spec.replicas


def get_cpu_limit(namespace=NAMESPACE, deployment_name=DEPLOYMENT_NAME):

    deployment = apps.read_namespaced_deployment(
        deployment_name,
        namespace
    )

    cpu_limit = deployment.spec.template.spec.containers[
        0
    ].resources.limits["cpu"]

    if cpu_limit.endswith("m"):
        return int(cpu_limit.replace("m", "")) / 1000

    return float(cpu_limit)


def scale_deployment(
    new_replicas,
    namespace=NAMESPACE,
    deployment_name=DEPLOYMENT_NAME
):

    body = {
        "spec": {
            "replicas": new_replicas
        }
    }

    apps.patch_namespaced_deployment_scale(
        deployment_name,
        namespace,
        body
    )

    print(
        f"🚀 Deployment scaled to {new_replicas} replicas"
    )


def increase_cpu_limit(
    max_cpu_limit_cores=None,
    namespace=NAMESPACE,
    deployment_name=DEPLOYMENT_NAME
):

    deployment = apps.read_namespaced_deployment(
        deployment_name,
        namespace
    )

    container = deployment.spec.template.spec.containers[0]

    current_limit = container.resources.limits["cpu"]

    if current_limit.endswith("m"):
        current_limit_millicores = int(
            current_limit[:-1]
        )
    else:
        current_limit_millicores = int(
            float(current_limit) * 1000
        )

    new_limit = current_limit_millicores + 200
    if max_cpu_limit_cores is not None and new_limit > max_cpu_limit_cores * 1000:
        raise ValueError(
            f"Increasing the CPU limit would exceed the configured maximum "
            f"of {max_cpu_limit_cores} cores."
        )

    container.resources.limits["cpu"] = (
        f"{new_limit}m"
    )

    apps.patch_namespaced_deployment(
        deployment_name,
        namespace,
        deployment
    )

    print(
        f"🔥 CPU limit increased to {new_limit}m"
    )


def restart_deployment(namespace=NAMESPACE, deployment_name=DEPLOYMENT_NAME):
    """Restart the deployment by patching with a restart annotation."""
    from datetime import datetime, timezone

    restarted_at = datetime.now(timezone.utc).isoformat()
    apps.patch_namespaced_deployment(
        deployment_name,
        namespace,
        {
            "spec": {
                "template": {
                    "metadata": {
                        "annotations": {
                            "kubectl.kubernetes.io/restartedAt": restarted_at
                        }
                    }
                }
            }
        }
    )

    print(
        "🔄 Deployment restarted (rollout triggered)"
    )