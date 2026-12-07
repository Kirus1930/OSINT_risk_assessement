'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const levelOrder = ['Низкий', 'Средний', 'Высокий', 'Критический'];
const levelColors = { 'Низкий': '#39b88b', 'Средний': '#e5b04e', 'Высокий': '#e38d43', 'Критический': '#d96370' };
const levelClass = { 'Низкий': 'low', 'Средний': 'medium', 'Высокий': 'high', 'Критический': 'critical' };
let activeOperator = '';
let currentScanId = null;
let toastTimer = null;

async function api(url, options = {}) {
  const response = await fetch(url, { credentials: 'same-origin', ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) } });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Ошибка HTTP ${response.status}`);
  return data;
}

function notify(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 3300);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function formatDate(value) {
  return new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
}

function classifyRisk(score) {
  if (score >= 31) return 'Критический';
  if (score >= 16) return 'Высокий';
  if (score >= 6) return 'Средний';
  return 'Низкий';
}

function collectRiskFactors() {
  return $$('.risk-confidence').map(select => ({
    key: select.dataset.riskKey,
    confidence: Number(select.value),
  })).filter(item => item.confidence > 0);
}

function calculateRiskPreview() {
  const selected = $$('.risk-confidence').filter(select => Number(select.value) > 0);
  const rawScore = selected.reduce((sum, select) => {
    return sum + Number(select.dataset.impact) * Number(select.dataset.exposure) * Number(select.value);
  }, 0);
  const score = Math.min(100, Math.round(rawScore));
  return {
    score,
    rawScore: Number(rawScore.toFixed(2)),
    level: classifyRisk(score),
    selectedCount: selected.length,
    confirmedCount: selected.filter(select => Number(select.value) === 1).length,
    indirectCount: selected.filter(select => Number(select.value) === 0.5).length,
  };
}

function updateRiskPreview() {
  const preview = calculateRiskPreview();
  const badge = $('#risk-preview-level');
  $('#risk-preview-score').textContent = `${preview.score} / 100`;
  badge.textContent = `${preview.level} риск`;
  badge.className = `risk-badge ${levelClass[preview.level]}`;
  $('#risk-preview-detail').textContent = preview.selectedCount
    ? `Факторов: ${preview.selectedCount}; подтверждено: ${preview.confirmedCount}; косвенно: ${preview.indirectCount}. Сумма до ограничения: ${preview.rawScore}.`
    : 'Факторы риска не выбраны. Текущая оценка — 0 баллов.';
}

function showView(name) {
  $$('.view').forEach(view => view.classList.toggle('active', view.id === `view-${name}`));
  $$('.nav-item').forEach(button => button.classList.toggle('active', button.dataset.view === name));
  $('#topbar-title').textContent = ({ dashboard: 'Обзор', search: 'Новая проверка', history: 'Журнал аудита' })[name] || 'Обзор';
  if (name === 'dashboard') refreshDashboard();
  if (name === 'history') refreshHistory();
}

function renderScans(scans) {
  const tbody = $('#scans-table');
  if (!scans.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">В текущей сессии ещё нет проверок.</td></tr>';
    return;
  }
  tbody.innerHTML = scans.map(scan => `<tr>
    <td>${escapeHtml(formatDate(scan.createdAt))}</td>
    <td><span class="id-chip">${escapeHtml(scan.id.slice(0, 8))}</span></td>
    <td>${escapeHtml(scan.usernames.join(', '))}</td>
    <td><strong>${scan.foundCount}</strong></td>
    <td><span class="risk-badge ${levelClass[scan.riskLevel]}">${escapeHtml(scan.riskLevel)} · ${scan.riskScore}</span></td>
    <td><button class="link-button" data-open-scan="${escapeHtml(scan.id)}">Открыть →</button></td>
  </tr>`).join('');
}

function drawChart(distribution) {
  const canvas = $('#risk-chart');
  const ctx = canvas.getContext('2d');
  const total = levelOrder.reduce((sum, level) => sum + (distribution[level] || 0), 0);
  $('#chart-total').textContent = total;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const center = canvas.width / 2;
  const radius = 82;
  const width = 22;
  if (!total) {
    ctx.beginPath(); ctx.arc(center, center, radius, 0, Math.PI * 2);
    ctx.strokeStyle = '#edf1f6'; ctx.lineWidth = width; ctx.stroke();
  } else {
    let start = -Math.PI / 2;
    levelOrder.forEach(level => {
      const count = distribution[level] || 0;
      if (!count) return;
      const angle = (count / total) * Math.PI * 2;
      ctx.beginPath(); ctx.arc(center, center, radius, start, start + angle - 0.025);
      ctx.strokeStyle = levelColors[level]; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.stroke();
      start += angle;
    });
  }
  $('#chart-legend').innerHTML = levelOrder.map(level => `<div class="legend-item"><span class="legend-swatch" style="background:${levelColors[level]}"></span><span>${level}</span><b>${distribution[level] || 0}</b></div>`).join('');
}

async function refreshDashboard() {
  try {
    const [dashboard, session, events] = await Promise.all([api('/api/dashboard'), api('/api/session'), api('/api/history?limit=500')]);
    $('#stat-scans').textContent = dashboard.scanCount;
    $('#stat-sources').textContent = dashboard.sourceCount;
    $('#stat-high').textContent = (dashboard.riskDistribution['Высокий'] || 0) + (dashboard.riskDistribution['Критический'] || 0);
    $('#stat-audit').textContent = events.total;
    drawChart(dashboard.riskDistribution);
    renderScans(session.scans);
  } catch (error) { notify(error.message); }
}

function renderReport(scan) {
  currentScanId = scan.id;
  $('#report-panel').hidden = false;
  $('#report-title').textContent = scan.fullName || scan.usernames.join(', ');
  $('#report-subtitle').textContent = `Проверка ${formatDate(scan.createdAt)} · ${scan.operator ? `Оператор: ${scan.operator}` : 'Оператор не указан'}${scan.email ? ` · ${scan.email}` : ''}`;
  $('#report-risk').innerHTML = `<span class="risk-badge ${levelClass[scan.risk.level]}">${escapeHtml(scan.risk.level)} риск · ${scan.risk.score} / 100</span>`;
  const breakdown = $('#report-risk-breakdown');
  if (scan.risk.flags.length) {
    const rows = scan.risk.flags.map(flag => `<div class="risk-breakdown-row"><span>${escapeHtml(flag.label)}</span><b>${flag.impact} × ${flag.exposure} × ${String(flag.confidence).replace('.', ',')} = ${String(flag.points).replace('.', ',')}</b></div>`).join('');
    breakdown.innerHTML = `<div class="risk-breakdown-heading"><strong>Расчёт оценки риска</strong><span>R = min(100; round(Σ(I × E × C)))</span></div>${rows}<div class="risk-breakdown-total"><span>Сумма до ограничения: ${String(scan.risk.uncappedScore ?? scan.risk.score).replace('.', ',')}</span><strong>Итог: ${scan.risk.score} / 100 · ${escapeHtml(scan.risk.level)}</strong></div>`;
  } else {
    breakdown.innerHTML = '<div class="risk-breakdown-heading"><strong>Расчёт оценки риска</strong><span>Факторы риска не выбраны · 0 / 100</span></div>';
  }
  const automaticSources = scan.sources.filter(source => source.type === 'sherlock').length;
  const manualSources = scan.sources.filter(source => source.type === 'manual').length;
  $('#report-kpis').innerHTML = `<div class="report-kpi"><span>Найдено профилей Sherlock</span><b>${automaticSources}</b></div><div class="report-kpi"><span>Проверено запросов к сайтам</span><b>${scan.checkedTotal}</b></div><div class="report-kpi"><span>Ссылок добавлено вручную</span><b>${manualSources}</b></div><div class="report-kpi"><span>Подтверждённых факторов риска</span><b>${scan.risk.flags.length}</b></div>`;
  const tbody = $('#results-table');
  if (!scan.sources.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">Публичные профили не найдены. Это не означает, что цифровой след отсутствует.</td></tr>';
  } else {
    tbody.innerHTML = scan.sources.map((source, index) => `<tr>
      <td><strong>${escapeHtml(source.siteName)}</strong>${source.type === 'manual' ? '<br><small>Введено вручную</small>' : ''}</td>
      <td>${escapeHtml(source.username)}</td>
      <td>${source.type === 'manual' ? 'Ручная ссылка' : escapeHtml(source.status)}</td>
      <td>${escapeHtml(source.httpStatus ?? '—')}</td>
      <td>${source.responseTime == null ? '—' : Math.round(source.responseTime * 1000)}</td>
      <td><a class="external-link" href="/source/${encodeURIComponent(scan.id)}/${index}" target="_blank" rel="noopener noreferrer">Открыть источник ↗</a></td>
    </tr>`).join('');
  }
  const factorText = scan.risk.flags.length
    ? scan.risk.flags.map(flag => `${flag.label} (I=${flag.impact}, E=${flag.exposure}, C=${String(flag.confidence).replace('.', ',')}: ${String(flag.points).replace('.', ',')} балла)`).join('; ')
    : 'Факторы риска не отмечены.';
  $('#results-note').textContent = `${factorText} · Найденные профили сами по себе не доказывают компрометацию.`;
  $('#report-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function openScan(id) {
  try {
    const scan = await api(`/api/scans/${encodeURIComponent(id)}`);
    renderReport(scan);
    showView('search');
    $('#report-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) { notify(error.message); }
}

async function refreshHistory() {
  const tbody = $('#history-table');
  tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">Загрузка журнала…</td></tr>';
  try {
    const data = await api('/api/history?limit=100');
    if (!data.events.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">Событий пока нет.</td></tr>';
      return;
    }
    const labels = { search: 'Запрос', search_failed: 'Ошибка поиска', report_view: 'Просмотр отчёта', source_view: 'Переход к источнику', session_clear: 'Очистка сессии', session_end: 'Завершение сессии' };
    tbody.innerHTML = data.events.map(event => `<tr>
      <td>${escapeHtml(formatDate(event.createdAt))}</td>
      <td>${escapeHtml(event.operator || '—')}</td>
      <td>${escapeHtml(labels[event.action] || event.action)}</td>
      <td>${escapeHtml(event.queryText || '—')}</td>
      <td>${escapeHtml(event.siteName || '—')}</td>
      <td>${event.resourceUrl ? `<a class="external-link" href="/audit-source/${event.id}" target="_blank" rel="noopener noreferrer">Ссылка ↗</a>` : '—'}</td>
    </tr>`).join('');
  } catch (error) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">${escapeHtml(error.message)}</td></tr>`;
  }
}

$$('.nav-item').forEach(button => button.addEventListener('click', () => showView(button.dataset.view)));
$$('[data-go]').forEach(button => button.addEventListener('click', () => showView(button.dataset.go)));
document.addEventListener('click', event => {
  const button = event.target.closest('[data-open-scan]');
  if (button) openScan(button.dataset.openScan);
});

$$('.risk-confidence').forEach(select => select.addEventListener('change', updateRiskPreview));
updateRiskPreview();

$('#search-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const body = {
    fullName: data.get('fullName'),
    email: data.get('email'),
    usernames: data.get('usernames'),
    profileUrls: data.get('profileUrls'),
    timeout: Number(data.get('timeout')),
    operator: data.get('operator'),
    riskFactors: collectRiskFactors(),
  };
  activeOperator = String(body.operator || '');
  $('#operator-avatar').textContent = activeOperator ? activeOperator.trim()[0].toUpperCase() : 'О';
  $('#submit-search').disabled = true;
  $('#submit-search').textContent = 'Поиск выполняется…';
  $('#loading-panel').hidden = false;
  $('#report-panel').hidden = true;
  try {
    const created = await api('/api/search', { method: 'POST', body: JSON.stringify(body) });
    const scan = await api(`/api/scans/${encodeURIComponent(created.id)}`);
    renderReport(scan);
    notify(`Проверка завершена. Найдено профилей: ${scan.sources.filter(item => item.type === 'sherlock').length}.`);
    refreshDashboard();
  } catch (error) {
    notify(error.message);
  } finally {
    $('#submit-search').disabled = false;
    $('#submit-search').innerHTML = '<span>⌕</span> Запустить поиск';
    $('#loading-panel').hidden = true;
  }
});

$('#reset-form').addEventListener('click', () => {
  $('#search-form').reset();
  updateRiskPreview();
  $('#report-panel').hidden = true;
});
$('#refresh-history').addEventListener('click', refreshHistory);
$('#clear-session').addEventListener('click', () => { $('#confirm-modal').hidden = false; });
$('#cancel-clear').addEventListener('click', () => { $('#confirm-modal').hidden = true; });
$('#confirm-clear').addEventListener('click', async () => {
  try {
    await api('/api/session/clear', { method: 'POST', body: JSON.stringify({ operator: activeOperator }) });
    $('#confirm-modal').hidden = true;
    $('#report-panel').hidden = true;
    $('#search-form').reset();
    updateRiskPreview();
    $('#report-title').textContent = 'Отчёт';
    $('#report-subtitle').textContent = '';
    $('#report-risk').innerHTML = '';
    $('#report-kpis').innerHTML = '';
    $('#results-table').innerHTML = '';
    $('#results-note').textContent = '';
    currentScanId = null;
    activeOperator = '';
    $('#operator-avatar').textContent = 'О';
    notify('Данные текущей сессии очищены. Журнал аудита сохранён.');
    showView('dashboard');
  } catch (error) { notify(error.message); }
});


(async function init() {
  try {
    const session = await api('/api/session');
    activeOperator = session.operator || '';
    $('#operator-avatar').textContent = activeOperator ? activeOperator.trim()[0].toUpperCase() : 'О';
    refreshDashboard();
  } catch (error) { notify(error.message); }
})();
