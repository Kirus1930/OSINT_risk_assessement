'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const AUDIT_DB = process.env.AUDIT_DB_PATH || path.join(DATA_DIR, 'audit.sqlite3');
const PORT = Number(process.env.PORT || 8000);
const HOST = process.env.HOST || '0.0.0.0';

const VENV_PYTHON = process.platform === 'win32'
  ? path.join(ROOT, '.venv', 'Scripts', 'python.exe')
  : path.join(ROOT, '.venv', 'bin', 'python');

const SYSTEM_PYTHON = process.platform === 'win32'
  ? 'python'
  : 'python3';

const PYTHON = process.env.PYTHON ||
  (fs.existsSync(VENV_PYTHON) ? VENV_PYTHON : SYSTEM_PYTHON);

const MOCK_SEARCH = process.env.MOCK_SEARCH === '1';
const SESSION_TTL_MS = 60 * 60 * 1000;
const sessions = new Map();

// Экспертная модель риска: R_i = I_i * E_i * C_i.
// I — возможное влияние (1..5), E — доступность/пригодность информации (1..5),
// C — достоверность подтверждения (0, 0.5 или 1).
const RISK_FLAGS = {
  email_public: { label: 'Корпоративный email опубликован в открытом доступе', impact: 2, exposure: 1 },
  email_leak_no_password: { label: 'Email обнаружен в подтверждённой утечке без пароля', impact: 3, exposure: 3 },
  email_leak_with_password: { label: 'Email и соответствующий пароль или хеш обнаружены в утечке', impact: 4, exposure: 4 },
  active_credential_exposed: { label: 'Подтверждено раскрытие действующего пароля, API-ключа или токена', impact: 5, exposure: 5 },
  role_department_contacts_public: { label: 'Публично раскрыты должность, подразделение, руководитель или рабочие контакты', impact: 2, exposure: 3 },
  internal_processes_public: { label: 'Опубликованы внутренние рабочие процессы, инструкции или порядок взаимодействия с подрядчиками', impact: 3, exposure: 4 },
  technology_stack_public: { label: 'Раскрыты используемые организацией программные продукты, технологии или их версии', impact: 3, exposure: 3 },
  internal_infrastructure_public: { label: 'В открытом доступе обнаружены внутренние адреса систем, IP-адреса, серверы или конфигурации', impact: 4, exposure: 4 },
  project_schedule_public: { label: 'Опубликованы сведения о текущих проектах, сроках, встречах или рабочем графике', impact: 3, exposure: 4 },
  precise_location_public: { label: 'Опубликованы точная геолокация или регулярные маршруты передвижения', impact: 3, exposure: 4 },
  metadata_exposure: { label: 'Метаданные файлов раскрывают автора, местоположение или внутреннюю информацию', impact: 2, exposure: 3 },
  personal_data_combination: { label: 'Совокупность персональных сведений помогает подтвердить личность или подготовить социальную инженерию', impact: 3, exposure: 4 },
  cross_account_linking: { label: 'Одинаковый никнейм позволяет связать личные и рабочие аккаунты', impact: 2, exposure: 4 },
  impersonation_profile: { label: 'Обнаружен поддельный профиль, выдающий себя за сотрудника или организацию', impact: 4, exposure: 4 },
  targeted_phishing_context: { label: 'Открытые сведения позволяют подготовить убедительный сценарий целевого фишинга', impact: 3, exposure: 4 },
};

const LEGACY_RISK_FLAGS = {
  internal_information: 'internal_infrastructure_public',
};

function classifyRisk(score) {
  if (score >= 31) return 'Критический';
  if (score >= 16) return 'Высокий';
  if (score >= 6) return 'Средний';
  return 'Низкий';
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  res.end(body);
}

function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map(part => part.trim()).filter(Boolean).map(part => {
    const index = part.indexOf('=');
    return index < 0 ? [part, ''] : [part.slice(0, index), decodeURIComponent(part.slice(index + 1))];
  }));
}

function getSession(req, res) {
  const cookies = parseCookies(req.headers.cookie || '');
  let id = cookies.sherlock_sid;
  let session = id && sessions.get(id);
  if (!session) {
    id = crypto.randomBytes(24).toString('hex');
    session = { id, createdAt: new Date().toISOString(), lastSeen: Date.now(), scans: new Map(), operator: '' };
    sessions.set(id, session);
    res.setHeader('Set-Cookie', `sherlock_sid=${id}; Path=/; HttpOnly; SameSite=Lax`);
  }
  session.lastSeen = Date.now();
  return session;
}

function readBody(req, limit = 100 * 1024) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (Buffer.byteLength(body) > limit) {
        reject(new Error('Request body is too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!body) return resolve({});
      try { resolve(JSON.parse(body)); } catch { reject(new Error('Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

function runPython(script, payload, timeoutMs = 8 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    const child = spawn(PYTHON, [path.join(ROOT, script)], { cwd: ROOT, windowsHide: true });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      child.kill();
      if (!settled) { settled = true; reject(new Error('Python worker timed out')); }
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', error => {
      clearTimeout(timer);
      if (!settled) { settled = true; reject(new Error(`Could not start Python (${PYTHON}): ${error.message}`)); }
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      let parsed;
      try { parsed = JSON.parse(stdout); } catch {
        return reject(new Error(`Python worker returned invalid data. ${stderr.slice(-1000)}`));
      }
      if (code !== 0 || parsed.error) return reject(new Error(parsed.error || `Python worker exited with code ${code}`));
      resolve(parsed);
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

async function audit(event) {
  await runPython('audit_store.py', { operation: 'insert', dbPath: AUDIT_DB, event }, 15000);
}

async function history(limit = 100) {
  return runPython('audit_store.py', { operation: 'list', dbPath: AUDIT_DB, limit }, 15000);
}

function getRisk(input) {
  // Поддерживается прежний формат riskFlags: ['email_leak_no_password'].
  // Новый формат: riskFactors: [{ key, confidence }].
  const entries = Array.isArray(input) ? input : [];
  const selected = new Map();
  for (const entry of entries) {
    const rawKey = typeof entry === 'string' ? entry : entry && entry.key;
    const key = LEGACY_RISK_FLAGS[rawKey] || rawKey;
    if (!RISK_FLAGS[key]) continue;
    const confidence = typeof entry === 'string'
      ? 1
      : Number(entry.confidence);
    if (![0, 0.5, 1].includes(confidence)) {
      throw new Error(`Недопустимый коэффициент достоверности для фактора: ${key}`);
    }
    if (confidence === 0) continue;
    // Один тип фактора учитывается один раз; при дублировании берётся более высокий C.
    selected.set(key, Math.max(selected.get(key) || 0, confidence));
  }

  const details = [...selected.entries()].map(([key, confidence]) => {
    const factor = RISK_FLAGS[key];
    const weight = factor.impact * factor.exposure;
    const points = Number((weight * confidence).toFixed(2));
    return {
      key,
      label: factor.label,
      impact: factor.impact,
      exposure: factor.exposure,
      weight,
      confidence,
      points,
      score: points,
    };
  });

  const uncappedScore = Number(details.reduce((sum, item) => sum + item.points, 0).toFixed(2));
  const score = Math.min(100, Math.round(uncappedScore));
  return {
    score,
    uncappedScore,
    level: classifyRisk(score),
    formula: 'R = min(100, round(Σ(I × E × C)))',
    flags: details,
  };
}

function validateUsernames(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(/[\n,;]+/);
  const usernames = [...new Set(list.map(item => String(item).trim()).filter(Boolean))];
  if (!usernames.length) throw new Error('Укажите хотя бы один никнейм.');
  if (usernames.length > 5) throw new Error('За один запрос можно проверить не более пяти никнеймов.');
  for (const username of usernames) {
    if (username.length > 64 || !/^[\p{L}\p{N}_.@{}-]+$/u.test(username)) {
      throw new Error(`Недопустимый формат никнейма: ${username}`);
    }
  }
  return usernames;
}

function validateUrls(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(/[\n,;]+/);
  const urls = [];
  for (const raw of list.map(v => String(v).trim()).filter(Boolean)) {
    let parsed;
    try { parsed = new URL(raw); } catch { throw new Error(`Некорректная ссылка: ${raw}`); }
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Разрешены только ссылки HTTP и HTTPS.');
    urls.push(parsed.toString());
    if (urls.length > 20) throw new Error('Можно добавить не более 20 ссылок.');
  }
  return urls;
}

function scanSummary(scan) {
  return {
    id: scan.id,
    createdAt: scan.createdAt,
    usernames: scan.usernames,
    fullName: scan.fullName,
    riskScore: scan.risk.score,
    riskLevel: scan.risk.level,
    foundCount: scan.sources.filter(source => source.type === 'sherlock').length,
    manualCount: scan.sources.filter(source => source.type === 'manual').length,
    checkedTotal: scan.checkedTotal,
  };
}

async function handleApi(req, res, url) {
  const session = getSession(req, res);
  if (req.method === 'GET' && url.pathname === '/api/session') {
    return sendJson(res, 200, {
      createdAt: session.createdAt,
      operator: session.operator,
      scans: [...session.scans.values()].map(scanSummary).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/dashboard') {
    const scans = [...session.scans.values()];
    const distribution = { 'Низкий': 0, 'Средний': 0, 'Высокий': 0, 'Критический': 0 };
    for (const scan of scans) distribution[scan.risk.level] += 1;
    return sendJson(res, 200, {
      scanCount: scans.length,
      sourceCount: scans.reduce((sum, scan) => sum + scan.sources.filter(source => source.type === 'sherlock').length, 0),
      riskDistribution: distribution,
      latest: scans.map(scanSummary).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 8),
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/history') {
    const requestedLimit = Number(url.searchParams.get('limit') || 100);
    const limit = Number.isFinite(requestedLimit) ? Math.min(500, Math.max(1, requestedLimit)) : 100;
    const [rows, auditStats] = await Promise.all([
      history(limit),
      runPython('audit_store.py', { operation: 'count', dbPath: AUDIT_DB }, 15000),
    ]);
    return sendJson(res, 200, { events: rows, total: auditStats.count });
  }

  if (req.method === 'POST' && url.pathname === '/api/search') {
    const body = await readBody(req);
    const usernames = validateUsernames(body.usernames);
    const profileUrls = validateUrls(body.profileUrls || []);
    const requestedTimeout = Number(body.timeout || 15);
    if (!Number.isFinite(requestedTimeout) || requestedTimeout < 1 || requestedTimeout > 60) {
      throw new Error('Тайм-аут должен быть от 1 до 60 секунд.');
    }
    const timeout = requestedTimeout;
    const operator = String(body.operator || '').trim().slice(0, 120);
    session.operator = operator;
    const risk = getRisk(Array.isArray(body.riskFactors) ? body.riskFactors : body.riskFlags);
    const fullName = String(body.fullName || '').trim().slice(0, 160);
    const email = String(body.email || '').trim().slice(0, 200);

    try {
      const engine = MOCK_SEARCH
        ? { found: [{ username: usernames[0], siteName: 'Example', url: `https://example.com/${encodeURIComponent(usernames[0])}`, siteUrl: 'https://example.com', status: 'Claimed', httpStatus: 200, responseTime: 0.1 }], checkedTotal: 1, statusCounts: { Claimed: 1 }, siteCount: 1 }
        : await runPython('search_worker.py', { usernames, timeout });

      const sources = engine.found.map((item, index) => ({
        ...item,
        type: 'sherlock',
        id: index,
      }));
      profileUrls.forEach((urlValue, index) => sources.push({
        username: usernames[0],
        siteName: `Введённая ссылка ${index + 1}`,
        url: urlValue,
        siteUrl: urlValue,
        status: 'Manual',
        httpStatus: null,
        responseTime: null,
        type: 'manual',
        id: sources.length,
      }));

      const scan = {
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        operator,
        fullName,
        email,
        usernames,
        sources,
        checkedTotal: engine.checkedTotal,
        siteCount: engine.siteCount,
        statusCounts: engine.statusCounts,
        risk,
      };
      session.scans.set(scan.id, scan);
      await audit({ sessionId: session.id, operator, action: 'search', queryText: usernames.join(', ') });
      return sendJson(res, 200, scan);
    } catch (error) {
      await audit({ sessionId: session.id, operator, action: 'search_failed', queryText: usernames.join(', ') });
      throw error;
    }
  }

  const scanMatch = url.pathname.match(/^\/api\/scans\/([a-f0-9-]{36})$/i);
  if (req.method === 'GET' && scanMatch) {
    const scan = session.scans.get(scanMatch[1]);
    if (!scan) return sendJson(res, 404, { error: 'Отчёт не найден в текущей сессии. Возможно, сессия завершена.' });
    await audit({ sessionId: session.id, operator: session.operator, action: 'report_view', queryText: scan.usernames.join(', ') });
    return sendJson(res, 200, scan);
  }

  if (req.method === 'POST' && url.pathname === '/api/session/clear') {
    const body = await readBody(req).catch(() => ({}));
    const operator = String(body.operator || session.operator || '').slice(0, 120);
    session.scans.clear();
    await audit({ sessionId: session.id, operator, action: 'session_clear', queryText: '' });
    session.operator = '';
    return sendJson(res, 200, { ok: true, message: 'Данные текущей сессии очищены. Журнал аудита сохранён.' });
  }

  if (req.method === 'POST' && url.pathname === '/api/session/end') {
    await audit({ sessionId: session.id, operator: session.operator, action: 'session_end', queryText: '' });
    sessions.delete(session.id);
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    return res.end();
  }

  return sendJson(res, 404, { error: 'Маршрут не найден.' });
}

async function handleAuditSource(req, res, url) {
  const session = getSession(req, res);
  const match = url.pathname.match(/^\/audit-source\/(\d+)$/);
  if (!match) return sendJson(res, 404, { error: 'Источник не найден.' });
  const record = await runPython('audit_store.py', { operation: 'get_source', dbPath: AUDIT_DB, id: Number(match[1]) }, 15000);
  if (!record || !/^https?:\/\//i.test(record.resourceUrl || '')) return sendJson(res, 404, { error: 'Ссылка отсутствует в журнале аудита.' });
  await audit({
    sessionId: session.id,
    operator: session.operator || record.operator,
    action: 'source_view',
    queryText: record.queryText,
    siteName: record.siteName,
    resourceUrl: record.resourceUrl,
  });
  res.writeHead(302, { Location: record.resourceUrl, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  res.end();
}

async function handleSource(req, res, url) {
  const session = getSession(req, res);
  const match = url.pathname.match(/^\/source\/([a-f0-9-]{36})\/(\d+)$/i);
  if (!match) return sendJson(res, 404, { error: 'Источник не найден.' });
  const scan = session.scans.get(match[1]);
  const source = scan && scan.sources[Number(match[2])];
  if (!source || !/^https?:\/\//i.test(source.url)) return sendJson(res, 404, { error: 'Источник недоступен в текущей сессии.' });
  await audit({
    sessionId: session.id,
    operator: session.operator,
    action: 'source_view',
    queryText: scan.usernames.join(', '),
    siteName: source.siteName,
    resourceUrl: source.url,
  });
  res.writeHead(302, { Location: source.url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  res.end();
}

function serveStatic(req, res, url) {
  const allowed = new Map([
    ['/', ['index.html', 'text/html; charset=utf-8']],
    ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
    ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ]);
  const entry = allowed.get(url.pathname);
  if (!entry) return sendJson(res, 404, { error: 'Страница не найдена.' });
  const filePath = path.join(PUBLIC, entry[0]);
  fs.readFile(filePath, (error, data) => {
    if (error) return sendJson(res, 500, { error: 'Не удалось прочитать файл интерфейса.' });
    res.writeHead(200, {
      'Content-Type': entry[1],
      'Content-Length': data.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
    });
    res.end(data);
  });
}

function createServer() {
  return http.createServer(async (req, res) => {
    let url;
    try { url = new URL(req.url, `http://${req.headers.host || 'localhost'}`); }
    catch { return sendJson(res, 400, { error: 'Некорректный URL.' }); }
    try {
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      if (url.pathname.startsWith('/source/')) return await handleSource(req, res, url);
      if (url.pathname.startsWith('/audit-source/')) return await handleAuditSource(req, res, url);
      if (req.method === 'GET') return serveStatic(req, res, url);
      return sendJson(res, 405, { error: 'Метод не поддерживается.' });
    } catch (error) {
      const status = /Укажите|никнейм|ссылк|формат|не более|Разрешены|Тайм-аут|Invalid JSON|Request body is too large/i.test(error.message)
        ? (error.message === 'Request body is too large' ? 413 : 400)
        : 500;
      return sendJson(res, status, { error: error.message || 'Внутренняя ошибка сервера.' });
    }
  });
}

const server = createServer();

const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.lastSeen > SESSION_TTL_MS) sessions.delete(id);
  }
}, 5 * 60 * 1000);
cleanupTimer.unref();

if (require.main === module) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  server.listen(PORT, HOST, () => {
    console.log(`Sherlock Web is running at http://localhost:${PORT}`);
    console.log('Search results are held in RAM for the browser session; only audit events are persistent.');
  });
  const shutdown = () => {
    clearInterval(cleanupTimer);
    sessions.clear();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createServer, getRisk, classifyRisk, RISK_FLAGS, validateUsernames, validateUrls };
