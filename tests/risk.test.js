'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { getRisk, classifyRisk, RISK_FLAGS } = require('../server');

function factor(key, confidence = 1) {
  return { key, confidence };
}

test('risk score uses I × E × C and rounds the total once', () => {
  const result = getRisk([
    factor('email_public', 0.5),
    factor('role_department_contacts_public', 0.5),
  ]);
  assert.equal(result.uncappedScore, 4);
  assert.equal(result.score, 4);
  assert.equal(result.level, 'Низкий');
  assert.equal(result.flags.length, 2);
  assert.equal(result.flags[0].points, 1);
  assert.equal(result.flags[1].points, 3);
});

test('risk level boundaries match the approved table', () => {
  assert.equal(classifyRisk(0), 'Низкий');
  assert.equal(classifyRisk(5), 'Низкий');
  assert.equal(classifyRisk(6), 'Средний');
  assert.equal(classifyRisk(15), 'Средний');
  assert.equal(classifyRisk(16), 'Высокий');
  assert.equal(classifyRisk(30), 'Высокий');
  assert.equal(classifyRisk(31), 'Критический');
  assert.equal(classifyRisk(100), 'Критический');
});

test('all selected factors are capped at 100 points', () => {
  const result = getRisk(Object.keys(RISK_FLAGS).map(key => factor(key, 1)));
  assert.ok(result.uncappedScore > 100);
  assert.equal(result.score, 100);
  assert.equal(result.level, 'Критический');
});

test('a non-confirmed factor adds no points and duplicate factors are counted once', () => {
  const result = getRisk([
    factor('email_leak_no_password', 0),
    factor('email_public', 0.5),
    factor('email_public', 1),
  ]);
  assert.equal(result.score, 2);
  assert.equal(result.flags.length, 1);
  assert.equal(result.flags[0].confidence, 1);
});

test('legacy riskFlags request format remains supported', () => {
  const result = getRisk(['email_leak_with_password', 'internal_information']);
  assert.equal(result.score, 32);
  assert.equal(result.level, 'Критический');
});

test('every UI factor has the same I and E coefficients as the backend', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const matches = [...html.matchAll(/data-risk-key="([a-z_]+)" data-impact="(\d+)" data-exposure="(\d+)"/g)];
  assert.equal(matches.length, Object.keys(RISK_FLAGS).length);
  for (const [, key, impact, exposure] of matches) {
    assert.ok(RISK_FLAGS[key], `Unknown UI risk factor: ${key}`);
    assert.equal(Number(impact), RISK_FLAGS[key].impact, `Impact mismatch for ${key}`);
    assert.equal(Number(exposure), RISK_FLAGS[key].exposure, `Exposure mismatch for ${key}`);
  }
});
