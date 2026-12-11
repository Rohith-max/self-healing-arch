<#
.SYNOPSIS
    Startup script for AI CPU Healing Agent with Prometheus & Grafana
    This script automates the complete setup and startup of the project.

.DESCRIPTION
    This script will:
    1. Start Minikube
    2. Create required namespaces (prod, monitoring)
    3. Install Prometheus & Grafana via Helm
    4. Deploy CPU demo application, Service, and ServiceMonitor
    5. Set up port forwarding for Prometheus (9090) and Grafana (3000)
    6. Start the Python AI healing agent
    7. Verify all components are healthy

.PREREQUISITES
    - Docker Desktop or Docker Engine
    - Minikube
    - kubectl
    - Helm
    - Python 3.11+
    - Groq API key in .env file

.EXAMPLE
    .\startup.ps1
#>

param(
    [switch]$SkipMinikubeStart,
    [switch]$SkipHelmInstall,
    [switch]$SkipAppDeploy,
    [switch]$NoPortForward,
    [switch]$NoAgent,
    [int]$MinikubeMemory = 4096,
    [int]$MinikubeCpus = 2
)

$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

function Write-Status {
    param([string]$Message)
    Write-Host "================================================"
    Write-Host "[INFO] $Message"
    Write-Host "================================================"
}

function Write-Step {
    param([string]$Message)
    Write-Host "[STEP] $Message" -ForegroundColor Yellow
}

function Write-Success {
    param([string]$Message)
    Write-Host "[OK] $Message" -ForegroundColor Green
}

function Write-ErrorMsg {
    param([string]$Message)
    Write-Host "[ERROR] $Message" -ForegroundColor Red
}

function Write-Warning {
    param([string]$Message)
    Write-Host "[WARN] $Message" -ForegroundColor Yellow
}

function Assert-LastExitCode {
    param([string]$Operation)
    if ($LASTEXITCODE -ne 0) {
        throw "$Operation failed with exit code $LASTEXITCODE"
    }
}

function Wait-PodsReady {
    param(
        [string]$Namespace,
        [string]$LabelSelector,
        [int]$TimeoutSeconds = 300
    )

    Write-Step "Waiting for pods in namespace '$Namespace' to be Ready..."
    $startTime = Get-Date

    do {
        $podsOutput = kubectl get pods -n $Namespace -l $LabelSelector -o json 2>$null
        if ($LASTEXITCODE -ne 0) {
            Write-Host "   No pods found yet, waiting..." -ForegroundColor Gray
        } else {
            $pods = @((ConvertFrom-Json -InputObject ($podsOutput -join "`n")).items)
            $notReady = @()
            foreach ($pod in $pods) {
                $ready = $pod.status.phase -eq "Succeeded"
                if (-not $ready) {
                    $ready = @($pod.status.conditions | Where-Object {
                        $_.type -eq "Ready" -and $_.status -eq "True"
                    }).Count -gt 0
                }
                if (-not $ready) {
                    $notReady += $pod
                }
            }

            if ($notReady.Count -gt 0) {
                Write-Host "   Waiting... ($($notReady.Count) pods not ready)" -ForegroundColor Gray
            } elseif ($pods.Count -gt 0) {
                Write-Success "All pods in namespace '$Namespace' are Ready"
                return
            } else {
                Write-Host "   No pods found yet, waiting..." -ForegroundColor Gray
            }
        }

        $elapsed = (Get-Date) - $startTime
        if ($elapsed.TotalSeconds -gt $TimeoutSeconds) {
            Write-ErrorMsg "Timeout waiting for pods in namespace '$Namespace'"
            kubectl get pods -n $Namespace -l $LabelSelector
            throw "Pods in namespace '$Namespace' did not become Ready"
        }

        Start-Sleep -Seconds 5
    } while ($true)
}

# ============================================
# MAIN EXECUTION
# ============================================

Write-Status "AI CPU Healing Agent - Automated Startup"

# Check prerequisites
Write-Step "Checking prerequisites..."

$prereqs = @(
    @{Cmd = "minikube"; Name = "Minikube"},
    @{Cmd = "kubectl"; Name = "kubectl"},
    @{Cmd = "helm"; Name = "Helm"},
    @{Cmd = "python"; Name = "Python"}
)

foreach ($p in $prereqs) {
    if (Get-Command $p.Cmd -ErrorAction SilentlyContinue) {
        Write-Success "$($p.Name) found"
    } else {
        Write-ErrorMsg "$($p.Name) not found in PATH. Please install it first."
        exit 1
    }
}

if (-not $NoAgent) {
    $hasGroqKey = -not [string]::IsNullOrWhiteSpace($env:GROQ_API_KEY)
    if (-not $hasGroqKey -and (Test-Path ".env")) {
        $envContents = Get-Content ".env" -Raw
        $keyMatch = [regex]::Match($envContents, '(?m)^\s*GROQ_API_KEY\s*=\s*(.+?)\s*$')
        if ($keyMatch.Success) {
            $keyValue = ($keyMatch.Groups[1].Value -split '#', 2)[0].Trim().Trim('"').Trim("'")
            $hasGroqKey = -not [string]::IsNullOrWhiteSpace($keyValue)
        }
    }
    if (-not $hasGroqKey) {
        throw "Set GROQ_API_KEY or add it to .env before starting the agent."
    }
}

Write-Success "All prerequisites met"

# Step 1: Start Minikube
if (-not $SkipMinikubeStart) {
    Write-Status "Step 1: Starting Minikube"
    Write-Step "Starting Minikube with ${MinikubeMemory}MB memory and ${MinikubeCpus} CPUs..."
    minikube start --memory=$MinikubeMemory --cpus=$MinikubeCpus --driver=docker
    Assert-LastExitCode "Minikube start"
    Write-Success "Minikube started"
} else {
    Write-Host "[SKIP] Skipping Minikube start (--SkipMinikubeStart)" -ForegroundColor Gray
}

# Step 2: Create Namespaces
Write-Status "Step 2: Creating Namespaces"
Write-Step "Creating namespace 'prod'..."
kubectl create namespace prod --dry-run=client -o yaml | kubectl apply -f -
Assert-LastExitCode "Creating namespace prod"

Write-Step "Creating namespace 'monitoring'..."
kubectl create namespace monitoring --dry-run=client -o yaml | kubectl apply -f -
Assert-LastExitCode "Creating namespace monitoring"

Write-Success "Namespaces created/verified"

# Step 3: Install Prometheus & Grafana via Helm
$monitoringNamespace = "monitoring"
$releaseJson = helm list --all-namespaces --filter "^monitoring$" --output json
Assert-LastExitCode "Checking for an existing monitoring Helm release"
$existingReleases = @((ConvertFrom-Json -InputObject ($releaseJson -join "`n")))
if ($existingReleases.Count -gt 1) {
    throw "Multiple Helm releases named 'monitoring' were found. Resolve the duplicate releases before continuing."
}
if ($existingReleases.Count -eq 1) {
    if ($existingReleases[0].status -ne "deployed") {
        throw "The existing 'monitoring' Helm release is not deployed (status: $($existingReleases[0].status)). Resolve it before continuing."
    }
    $monitoringNamespace = $existingReleases[0].namespace
    Write-Status "Reusing deployed monitoring release in namespace '$monitoringNamespace'"
    if (-not $SkipHelmInstall) {
        $effectiveValuesJson = helm get values monitoring --namespace $monitoringNamespace --all --output json
        Assert-LastExitCode "Checking Grafana dashboard sidecar settings"
        $effectiveValues = ConvertFrom-Json -InputObject ($effectiveValuesJson -join "`n")
        if (-not $effectiveValues.grafana.sidecar.dashboards.skipReload) {
            $chartVersion = $existingReleases[0].chart -replace '^kube-prometheus-stack-', ''
            if ($chartVersion -eq $existingReleases[0].chart) {
                throw "Unable to determine the chart version for the existing 'monitoring' release."
            }

            Write-Step "Disabling Grafana sidecar's password-protected dashboard reload..."
            helm upgrade monitoring prometheus-community/kube-prometheus-stack `
                --namespace $monitoringNamespace `
                --version $chartVersion `
                --reuse-values `
                --set grafana.sidecar.dashboards.skipReload=true `
                --wait `
                --timeout 10m
            Assert-LastExitCode "Updating Grafana dashboard sidecar settings"
        }
    }
}

if (-not $SkipHelmInstall) {
    if ($existingReleases.Count -eq 0) {
        Write-Status "Step 3: Installing Prometheus & Grafana (kube-prometheus-stack)"

        Write-Step "Adding Helm repository..."
        helm repo add prometheus-community https://prometheus-community.github.io/helm-charts --force-update
        Assert-LastExitCode "Adding Prometheus Helm repository"
        helm repo update
        Assert-LastExitCode "Updating Helm repositories"

        Write-Step "Installing kube-prometheus-stack (this may take a few minutes)..."
        helm upgrade --install monitoring prometheus-community/kube-prometheus-stack `
            --namespace $monitoringNamespace `
            --create-namespace `
            --set grafana.sidecar.dashboards.skipReload=true `
            --wait `
            --timeout 10m
        Assert-LastExitCode "Installing kube-prometheus-stack"

        Write-Success "Prometheus & Grafana installed"
    }
} else {
    Write-Host "[SKIP] Skipping Helm install (--SkipHelmInstall)" -ForegroundColor Gray
}

# Wait for monitoring pods
Write-Status "Waiting for Monitoring Stack to be Ready"
# kube-prometheus-stack creates pods with various labels; wait for key components
Write-Step "Waiting for Prometheus pods..."
Wait-PodsReady -Namespace $monitoringNamespace -LabelSelector "app.kubernetes.io/name=prometheus" -TimeoutSeconds 600

Write-Step "Waiting for Grafana pods..."
Wait-PodsReady -Namespace $monitoringNamespace -LabelSelector "app.kubernetes.io/name=grafana" -TimeoutSeconds 600

Write-Step "Waiting for Alertmanager pods..."
Wait-PodsReady -Namespace $monitoringNamespace -LabelSelector "app.kubernetes.io/name=alertmanager" -TimeoutSeconds 600

Write-Success "Monitoring stack core components are ready"

# Step 4: Deploy CPU Demo Application
if (-not $SkipAppDeploy) {
    Write-Status "Step 4: Deploying CPU Demo Application"

    Write-Step "Applying cpu-demo-app.yaml..."
    kubectl apply -f k8s/cpu-demo-app.yaml
    Assert-LastExitCode "Applying cpu-demo-app.yaml"

    Write-Step "Applying service.yaml..."
    kubectl apply -f k8s/service.yaml
    Assert-LastExitCode "Applying service.yaml"

    Write-Step "Applying servicemonitor.yaml..."
    kubectl apply -f k8s/servicemonitor.yaml
    Assert-LastExitCode "Applying servicemonitor.yaml"

    Write-Success "Application resources deployed"
} else {
    Write-Host "[SKIP] Skipping app deploy (--SkipAppDeploy)" -ForegroundColor Gray
}

# Wait for app pods
Write-Status "Waiting for CPU Demo App to be Ready"
Wait-PodsReady -Namespace "prod" -LabelSelector "app=cpu-demo-app" -TimeoutSeconds 180

# Verify metrics are being scraped
Write-Status "Step 5: Verifying Prometheus Metrics"
Write-Step "Checking if CPU metrics are available in Prometheus..."

$promPortForward = $null
$grafanaPortForward = $null
$keepPortForwards = $false
try {
    $promPortForward = Start-Process -FilePath "kubectl" -ArgumentList "port-forward -n $monitoringNamespace svc/monitoring-kube-prometheus-prometheus 9090:9090" -PassThru -WindowStyle Hidden
    if (-not $NoPortForward) {
        $grafanaPortForward = Start-Process -FilePath "kubectl" -ArgumentList "port-forward -n $monitoringNamespace svc/monitoring-grafana 3000:80" -PassThru -WindowStyle Hidden
    }

    Write-Status "Verifying Prometheus metrics"
    $requiredMetrics = [ordered]@{
        CPU = 'sum(rate(container_cpu_usage_seconds_total{namespace="prod",pod=~"cpu-demo-app-.*",container!="POD"}[1m]))'
        Memory = '100 * sum(container_memory_working_set_bytes{namespace="prod",pod=~"cpu-demo-app-.*",container!="POD"}) / sum(kube_pod_container_resource_limits{namespace="prod",pod=~"cpu-demo-app-.*",resource="memory",container!=""})'
        NetworkRX = 'sum(rate(node_network_receive_bytes_total{namespace="prod",pod=~"cpu-demo-app-.*",device!="lo"}[1m]))'
        NetworkTX = 'sum(rate(node_network_transmit_bytes_total{namespace="prod",pod=~"cpu-demo-app-.*",device!="lo"}[1m]))'
        DiskRead = 'sum(rate(container_fs_reads_bytes_total{namespace="prod",pod=~"cpu-demo-app-.*",container!="POD"}[1m]))'
        DiskWrite = 'sum(rate(container_fs_writes_bytes_total{namespace="prod",pod=~"cpu-demo-app-.*",container!="POD"}[1m]))'
        Restarts = 'sum(kube_pod_container_status_restarts_total{namespace="prod",pod=~"cpu-demo-app-.*"})'
        PodCount = 'count(kube_pod_status_phase{namespace="prod",phase="Running",pod=~"cpu-demo-app-.*"})'
    }
    foreach ($metricName in $requiredMetrics.Keys) {
        $metricReady = $false
        $encodedQuery = [Uri]::EscapeDataString($requiredMetrics[$metricName])
        for ($attempt = 0; $attempt -lt 60; $attempt++) {
            try {
                $response = Invoke-RestMethod -Uri "http://localhost:9090/api/v1/query?query=$encodedQuery" -TimeoutSec 5
                if ($response.status -eq "success" -and $response.data.result.Count -gt 0) {
                    $metricReady = $true
                    break
                }
            } catch {
            }
            Start-Sleep -Seconds 2
        }
        if (-not $metricReady) {
            throw "Prometheus did not return the required '$metricName' metric for the demo application."
        }
        Write-Success "$metricName metric found"
    }

    Write-Status "Provisioning Grafana Dashboard"
    kubectl create configmap ai-cpu-healing-dashboard `
        --from-file=grafana-dashboard.json=grafana-dashboard.json `
        --namespace $monitoringNamespace --dry-run=client -o yaml |
        kubectl label --local -f - grafana_dashboard=1 --overwrite -o yaml |
        kubectl apply -f -
    Assert-LastExitCode "Provisioning Grafana dashboard ConfigMap"
    Write-Success "Dashboard ConfigMap applied; Grafana will load it automatically"
    $keepPortForwards = -not $NoPortForward
} finally {
    if (-not $keepPortForwards -and $promPortForward -and -not $promPortForward.HasExited) { Stop-Process -Id $promPortForward.Id -Force }
    if (-not $keepPortForwards -and $grafanaPortForward -and -not $grafanaPortForward.HasExited) { Stop-Process -Id $grafanaPortForward.Id -Force }
}

if (-not $NoPortForward) {
    Write-Status "Step 6: Port forwarding active"
    Write-Host "   Prometheus: http://localhost:9090" -ForegroundColor Cyan
    Write-Host "   Grafana:    http://localhost:3000" -ForegroundColor Cyan
} else {
    Write-Host "[INFO] Port forwards stopped after dashboard import" -ForegroundColor Gray
}

# Step 7: Start Python Agent
if (-not $NoAgent) {
    Write-Status "Step 7: Starting AI Healing Agent"

    Write-Step "Preparing Python virtual environment..."
    if (-not (Test-Path ".venv\Scripts\python.exe")) {
        python -m venv .venv
        Assert-LastExitCode "Creating Python virtual environment"
    }
    Write-Step "Installing/updating Python dependencies..."
    & ".venv\Scripts\python.exe" -m pip install -r requirements.txt -q
    Assert-LastExitCode "Installing Python dependencies"

    Write-Success "Dependencies ready"
    Write-Host ""
    Write-Host "================================================"
    Write-Host "[INFO] Starting AI Healing Controller..."
    Write-Host "================================================"
    Write-Host "Press Ctrl+C to stop the agent" -ForegroundColor Yellow
    Write-Host ""

    & ".venv\Scripts\python.exe" agent.py
    Assert-LastExitCode "Running the healing agent"
} else {
    Write-Host "[SKIP] Skipping agent startup (--NoAgent)" -ForegroundColor Gray
    Write-Host ""
    Write-Host "To start the agent manually:" -ForegroundColor Cyan
    Write-Host "  .venv\Scripts\Activate.ps1" -ForegroundColor Gray
    Write-Host "  python agent.py" -ForegroundColor Gray
}

Write-Status "Startup Complete"
Write-Host ""
Write-Host "Summary:" -ForegroundColor Cyan
Write-Host "  [OK] Minikube running" -ForegroundColor Green
Write-Host "  [OK] Namespaces: prod, monitoring" -ForegroundColor Green
Write-Host "  [OK] Prometheus & Grafana deployed" -ForegroundColor Green
Write-Host "  [OK] CPU Demo App deployed with ServiceMonitor" -ForegroundColor Green
if (-not $NoPortForward) {
    Write-Host "  [OK] Port forwarding active" -ForegroundColor Green
    Write-Host "     Prometheus: http://localhost:9090" -ForegroundColor Gray
    Write-Host "     Grafana:    http://localhost:3000" -ForegroundColor Gray
}
Write-Host ""
Write-Host "Grafana Dashboard Queries:" -ForegroundColor Cyan
Write-Host "  CPU Usage: 100 * sum(rate(container_cpu_usage_seconds_total{namespace=\"prod\",pod=~\"cpu-demo-app-.*\",container!=\"POD\"}[1m])) / sum(kube_pod_container_resource_limits{namespace=\"prod\",pod=~\"cpu-demo-app-.*\",resource=\"cpu\",container!=\"\"})" -ForegroundColor Gray
Write-Host "  Memory:    100 * sum(container_memory_working_set_bytes{namespace=\"prod\",pod=~\"cpu-demo-app-.*\",container!=\"POD\"}) / sum(kube_pod_container_resource_limits{namespace=\"prod\",pod=~\"cpu-demo-app-.*\",resource=\"memory\",container!=\"\"})" -ForegroundColor Gray
Write-Host "  Network RX: sum(rate(node_network_receive_bytes_total{namespace=\"prod\",pod=~\"cpu-demo-app-.*\",device!=\"lo\"}[1m]))" -ForegroundColor Gray
Write-Host "  Network TX: sum(rate(node_network_transmit_bytes_total{namespace=\"prod\",pod=~\"cpu-demo-app-.*\",device!=\"lo\"}[1m]))" -ForegroundColor Gray
Write-Host "  Disk Read:  sum(rate(container_fs_reads_bytes_total{namespace=\"prod\",pod=~\"cpu-demo-app-.*\"}[1m]))" -ForegroundColor Gray
Write-Host "  Disk Write: sum(rate(container_fs_writes_bytes_total{namespace=\"prod\",pod=~\"cpu-demo-app-.*\"}[1m]))" -ForegroundColor Gray
Write-Host "  Pod Count:  count(kube_pod_status_phase{namespace=\"prod\",phase=\"Running\",pod=~\"cpu-demo-app-.*\"})" -ForegroundColor Gray
Write-Host "  Restarts:   sum(kube_pod_container_status_restarts_total{namespace=\"prod\",pod=~\"cpu-demo-app-.*\"})" -ForegroundColor Gray