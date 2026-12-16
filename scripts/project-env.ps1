# Dot-source in a dedicated development shell. Leave the installed DSH profile alone.
$SynapProjectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$SynapProjectTemp = Join-Path $SynapProjectRoot 'tmp/learning'
[void][System.IO.Directory]::CreateDirectory($SynapProjectTemp)
$env:TEMP = $SynapProjectTemp
$env:TMP = $SynapProjectTemp
$env:TMPDIR = $SynapProjectTemp
$env:npm_config_cache = Join-Path $SynapProjectTemp 'npm'
$env:PYTHONDONTWRITEBYTECODE = '1'
$env:SYNAP_DATA = Join-Path $SynapProjectRoot 'var'
$env:SYNAP_ARCHIVE = Join-Path $env:SYNAP_DATA 'governance'
$env:SYNAP_HOME = Join-Path $SynapProjectRoot '.work/client'
$env:SYNAP_PILOT_HOME = Join-Path $SynapProjectRoot '.synap-pilot'
