$ErrorActionPreference = 'Stop'

$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Push-Location $ProjectRoot

try {
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
        throw 'Node.js не найден. Установите Node.js версии 18 или новее и повторите запуск.'
    }

    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
        throw 'npm не найден. Переустановите Node.js с включённым npm и повторите запуск.'
    }

    if (-not (Test-Path '.venv\Scripts\python.exe')) {
        if (Get-Command py -ErrorAction SilentlyContinue) {
            py -3 -m venv .venv
        }
        elseif (Get-Command python -ErrorAction SilentlyContinue) {
            python -m venv .venv
        }
        else {
            throw 'Python 3 не найден. Установите Python 3.9 или новее и добавьте его в PATH.'
        }

        if ($LASTEXITCODE -ne 0) {
            throw 'Не удалось создать виртуальное окружение Python.'
        }
    }

    $pythonPath = (Resolve-Path '.venv\Scripts\python.exe').Path

    & $pythonPath -m pip install --upgrade pip

    if ($LASTEXITCODE -ne 0) {
        throw 'Не удалось обновить pip.'
    }

    & $pythonPath -m pip install -r requirements-web.txt

    if ($LASTEXITCODE -ne 0) {
        throw 'Не удалось установить Python-зависимости Sherlock.'
    }

    $env:PYTHON = $pythonPath

    npm start

    if ($LASTEXITCODE -ne 0) {
        throw 'Веб-сервер завершился с ошибкой.'
    }
}
finally {
    Pop-Location
}
