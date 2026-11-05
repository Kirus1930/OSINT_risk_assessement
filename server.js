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
const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const MOCK_SEARCH = process.env.MOCK_SEARCH === '1';
const SESSION_TTL_MS = 60 * 60 * 1000;
const sessions = new Map();

const RISK_FLAGS = {
  email_leak_no_password: { label: 'Email обнаружен в утечке без пароля', score: 1 },
  email_leak_with_password: { label: 'Email обнаружен в утечке вместе с паролем', score: 5 },
  internal_information: { label: 'Публично раскрыта внутренняя информация', score: 10 },
};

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
