import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareSemver,
  computeAdminSummary,
  isUpgradeAvailable,
  makeR2Prefix,
  normalizeDomain,
  safeHttpsUrl,
  selectBestFitAccount,
  validateTrxId,
  type CatalogProject,
  type CfAccountRecord,
  type CfAccountStatus,
  type DeploymentRecord,
} from './types';
import { decryptToken, encryptToken, sha256Hex, timingSafeEqual } from './crypto';

test('normalizeDomain strips protocol, www, paths and rejects invalid values', () => {
  assert.deepEqual(normalizeDomain('HTTPS://www.TopupZone.BD/checkout?a=1'), {
    valid: true,
    normalized: 'topupzone.bd',
  });
  assert.equal(normalizeDomain('localhost').valid, false);
  assert.equal(normalizeDomain('192.168.1.10').valid, false);
  assert.equal(normalizeDomain('bad domain').valid, false);
});

test('validateTrxId normalizes uppercase alphanumeric transaction IDs', () => {
  assert.deepEqual(validateTrxId(' bks92-kl84m '), { valid: true, normalized: 'BKS92KL84M' });
  assert.equal(validateTrxId('123').valid, false);
});

test('selectBestFitAccount picks smallest fitting active headroom', () => {
  const pool: Array<{ id: string; status: CfAccountStatus; max_capacity: number; used_capacity: number }> = [
    { id: 'full', status: 'full', max_capacity: 100, used_capacity: 100 },
    { id: 'empty', status: 'active', max_capacity: 100, used_capacity: 0 },
    { id: 'half', status: 'active', max_capacity: 100, used_capacity: 50 },
    { id: 'tight', status: 'active', max_capacity: 100, used_capacity: 80 },
    { id: 'flagged', status: 'flagged', max_capacity: 100, used_capacity: 80 },
  ];

  assert.equal(selectBestFitAccount(pool, 20)?.id, 'tight');
  assert.equal(selectBestFitAccount(pool, 50)?.id, 'half');
  assert.equal(selectBestFitAccount(pool, 100)?.id, 'empty');
});

test('AES-GCM encryptToken and decryptToken round-trip cleanly', async () => {
  const masterKey = 'test-master-secret-key-for-aes-gcm-256';
  const rawToken = 'cf_live_token_example_9981273645';
  const encrypted = await encryptToken(rawToken, masterKey);
  assert.ok(encrypted.startsWith('v1:'));
  assert.notEqual(encrypted, rawToken);
  const decrypted = await decryptToken(encrypted, masterKey);
  assert.equal(decrypted, rawToken);
});

test('sha256Hex and timingSafeEqual verify one-time tokens', async () => {
  const hashA = await sha256Hex('one-time-job-token');
  const hashB = await sha256Hex('one-time-job-token');
  const hashC = await sha256Hex('different-token');
  assert.equal(hashA.length, 64);
  assert.equal(timingSafeEqual(hashA, hashB), true);
  assert.equal(timingSafeEqual(hashA, hashC), false);
});

test('safeHttpsUrl blocks javascript and data protocols', () => {
  assert.equal(safeHttpsUrl('https://demo.example.com/live'), 'https://demo.example.com/live');
  assert.equal(safeHttpsUrl('javascript:alert(1)'), null);
  assert.equal(safeHttpsUrl('data:text/html,<script>alert(1)</script>'), null);
});

test('compareSemver and isUpgradeAvailable detect newer releases', () => {
  assert.equal(compareSemver('2.4.1', '2.3.9'), 1);
  assert.equal(compareSemver('1.8.0', '1.8.0'), 0);
  assert.equal(isUpgradeAvailable('2.3.0', '2.4.1'), true);
  assert.equal(isUpgradeAvailable('2.4.1', '2.4.1'), false);
  assert.equal(makeR2Prefix('dep_9f41a2b0'), 'sites/dep_9f41a2b0/');
});

test('computeAdminSummary aggregates revenue, pool headroom, upgrades, and cron items', () => {
  const nowMs = Date.parse('2026-12-19T12:00:00.000Z');
  const projects = [
    { id: 'p1', bundle_version: '2.0.0' },
  ] as unknown as CatalogProject[];
  const accounts = [
    { id: 'a1', status: 'full', max_capacity: 100, used_capacity: 100 },
    { id: 'a2', status: 'active', max_capacity: 100, used_capacity: 40 },
  ] as unknown as CfAccountRecord[];
  const deployments = [
    {
      id: 'd1',
      project_id: 'p1',
      amount_bdt: 4500,
      status: 'live',
      payment_verified_at: '2026-12-01T00:00:00.000Z',
      deployed_version: '1.9.0',
      expires_at: '2026-12-18T00:00:00.000Z',
    },
    {
      id: 'd2',
      project_id: 'p1',
      amount_bdt: 1200,
      status: 'payment_submitted',
      payment_verified_at: null,
      deployed_version: null,
      expires_at: null,
    },
  ] as unknown as DeploymentRecord[];

  const summary = computeAdminSummary(projects, accounts, deployments, nowMs);
  assert.equal(summary.verifiedRevenueBdt, 4500);
  assert.equal(summary.pendingRevenueBdt, 1200);
  assert.equal(summary.liveCount, 1);
  assert.equal(summary.pendingPaymentCount, 1);
  assert.equal(summary.freeActiveCapacity, 60);
  assert.equal(summary.upgradesReadyCount, 1);
  assert.equal(summary.cronEligibleCount, 1);
});
