$ErrorActionPreference = 'Stop'

if (-not (Test-Path '.venv')) {
    if (Get-Command py -ErrorAction SilentlyContinue) {
        py -3 -m venv .venv
    } else {
        python -m venv .venv
    }
}

$pythonPath = (Resolve-Path '.venv\Scripts\python.exe').Path
& $pythonPath -m pip install --upgrade pip
& $pythonPath -m pip install -r requirements-web.txt
$env:PYTHON = $pythonPath
npm start
