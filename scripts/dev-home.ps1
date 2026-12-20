# Otto's Windows dev lane. Paseo's readers receive PASEO_* values; existing Otto
# settings and checkout-local data keep their names. Explicit homes are never seeded.
function Initialize-OttoDevEnvironment {
    foreach ($ottoVariable in (Get-ChildItem Env:OTTO_*)) {
        $paseoName = 'PASEO_' + $ottoVariable.Name.Substring(5)
        if (-not (Test-Path "Env:$paseoName")) {
            [Environment]::SetEnvironmentVariable($paseoName, $ottoVariable.Value, 'Process')
        }
    }
    $devPort = if ($env:PASEO_DEV_DAEMON_PORT) { $env:PASEO_DEV_DAEMON_PORT } elseif ($env:PASEO_SERVICE_DAEMON_PORT) { $env:PASEO_SERVICE_DAEMON_PORT } else { '6788' }
    $managedHome = -not $env:PASEO_HOME -or $env:PASEO_DEV_MANAGED_HOME -eq '1'
    if (-not $env:PASEO_HOME) {
        $devRoot = if ($env:PASEO_DEV_ROOT) { $env:PASEO_DEV_ROOT } else { (Resolve-Path "$PSScriptRoot\..").Path }
        $env:PASEO_HOME = if ($env:PASEO_DEV_HOME) { $env:PASEO_DEV_HOME } else { Join-Path $devRoot 'packages\desktop\.dev\otto-home' }
    }
    if (-not $env:PASEO_LISTEN) {
        $env:PASEO_LISTEN = if ($env:PASEO_SERVICE_DAEMON_PORT) { "0.0.0.0:$devPort" } else { "127.0.0.1:$devPort" }
    }
    if ($env:PASEO_LISTEN -match ':(\d+)$') { $devPort = $Matches[1] }
    $env:PASEO_DEV_DAEMON_PORT = $devPort
    $env:OTTO_DEV_DAEMON_PORT = $devPort
    if (-not $env:PASEO_CORS_ORIGINS) { $env:PASEO_CORS_ORIGINS = '*' }
    if (-not $env:PASEO_LOCAL_MODELS_DIR) { $env:PASEO_LOCAL_MODELS_DIR = Join-Path $env:USERPROFILE '.otto\models\local-speech' }
    $env:OTTO_HOME = $env:PASEO_HOME
    $env:OTTO_LISTEN = $env:PASEO_LISTEN
    if ($managedHome) {
        $env:PASEO_DEV_MANAGED_HOME = '1'
        $env:OTTO_DEV_MANAGED_HOME = '1'
        if ($env:PASEO_DEV_SEED_HOME) {
            node (Join-Path $PSScriptRoot 'seed-dev-home.mjs') $env:PASEO_DEV_SEED_HOME $env:PASEO_HOME | Out-Host
            if ($LASTEXITCODE -ne 0) { throw 'Could not seed the Otto dev home' }
        }
        node (Join-Path $PSScriptRoot 'otto/seed-dev-config.mjs') (Join-Path $env:PASEO_HOME 'config.json') $env:PASEO_LISTEN
        if ($LASTEXITCODE -ne 0) { throw 'Could not seed the Otto dev configuration' }
    } else {
        New-Item -ItemType Directory -Force -Path $env:PASEO_HOME | Out-Null
    }
    return [pscustomobject]@{
        Port = $devPort
        Home = $env:PASEO_HOME
        Listen = $env:PASEO_LISTEN
        Endpoint = if ($env:PASEO_DEV_DAEMON_ENDPOINT) { $env:PASEO_DEV_DAEMON_ENDPOINT } else { $env:PASEO_LISTEN -replace '^(127\.0\.0\.1|0\.0\.0\.0):', 'localhost:' }
        ManagedHome = $managedHome
    }
}
