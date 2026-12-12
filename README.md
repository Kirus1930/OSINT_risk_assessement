# OSINT_risk_assessement
Тема: Разработка информационной системы для оценки цифрового следа сотрудника на основе методов OSINT.

Ссылка на GitHub: https://github.com/Kirus1930/OSINT_risk_assessement

**Данная информационная система не имеет возможности обхода настроек приватности! Поиск производится исключительно по открытым источникам информации!**

### Структура проекта
OSINT_risk_assessement/
├── server.js                 # HTTP-сервер и API
├── package.json              # Команды Node.js
├── requirements-web.txt      # Зависимости Python
├── pyproject.toml             # Метаданные и зависимости Sherlock
├── search_worker.py          # Адаптер поиска
├── audit_store.py            # Работа с SQLite
├── start-web.ps1             # Запуск Windows
├── start-web.sh              # Запуск Linux/macOS
├── Dockerfile.web             # Docker-образ
├── docker-compose.yml         # Конфигурация контейнера
├── public/
│   ├── index.html             # Разметка интерфейса
│   ├── app.js                 # Клиентская логика
│   └── style.css              # Стили
├── sherlock_project/          # Движок Sherlock
│   ├── sherlock.py
│   ├── sites.py
│   ├── result.py
│   ├── notify.py
│   └── resources/data.json    # Список площадок
├── tests/
│   ├── risk.test.js
│   └── web.test.js
└── data/
    └── audit.sqlite3          # SQLite-аудит

### Установка зависимостей
На Windows:

```powershell
cd C:\...\OSINT_risk_assessement

py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1

python -m pip install --upgrade pip
python -m pip install -r requirements-web.txt
```

На Linux:

```bash
cd C:/.../OSINT_risk_assessement

python -m pip install --upgrade pip
python -m pip install -r requirements-web.txt
```

Docker:

```
docker compose up --build
```

### Запуск проекта
На Windows:

```powershell
npm start

# Вместо ввода команд вручную, можно запустить скрипт start-web.ps1
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\start-web.ps1

# Перейти по адресу: http://localhost:8000
```

На Linux:

```bash
chmod +x start-web.sh
./start-web.sh

# Перейти по адресу: http://localhost:8000
```

### Инструкция по использованию
1) Откройте раздел «Новая проверка».
* При необходимости укажите ФИО и email. Эти сведения используются как контекст отчёта и не передаются модулю поиска.
2) Введите от одного до пяти никнеймов. Можно указывать каждый никнейм с новой строки.
* При необходимости добавьте до 20 известных ссылок на профили. Они не проверяются Sherlock, а добавляются в отчёт с пометкой «Введено вручную».
3) Укажите тайм-аут от 1 до 60 секунд. По умолчанию – 15 секунд.
4) Введите имя или идентификатор оператора.
5) Для каждого фактора риска выберите достоверность: «Не обнаружено», «Косвенно» или «Подтверждено».
6) Нажмите «Запустить поиск» и дождитесь отчёта.
