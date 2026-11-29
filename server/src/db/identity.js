'use strict';

const crypto = require('crypto');

module.exports = function createIdentityStore(db, hashToken, { getConfig, setConfig, setConfigIfAbsent, deleteConfig }) {
  const stmts = {
    insertApiToken: db.prepare(`INSERT INTO api_tokens
      (id, name, token_hash, scope, agent_ids, expires_at, created_at, created_by)
      VALUES (@id, @name, @token_hash, @scope, @agent_ids, @expires_at, @created_at, @created_by)`),
    getApiTokenByHash: db.prepare('SELECT * FROM api_tokens WHERE token_hash=?'),
    getApiTokenById: db.prepare('SELECT * FROM api_tokens WHERE id=?'),
    listApiTokens: db.prepare('SELECT * FROM api_tokens ORDER BY created_at DESC'),
    touchApiToken: db.prepare('UPDATE api_tokens SET last_used_at=?, last_used_ip=? WHERE id=?'),
    revokeApiToken: db.prepare('UPDATE api_tokens SET revoked=1 WHERE id=?'),
    insertSession: db.prepare(`INSERT INTO sessions (id, admin, ip, ua, created_at, last_seen, expires_at, remember)
      VALUES (@id, @admin, @ip, @ua, @created_at, @last_seen, @expires_at, @remember)`),
    getSessionRow: db.prepare('SELECT * FROM sessions WHERE id=?'),
    listSessions: db.prepare('SELECT * FROM sessions WHERE revoked=0 ORDER BY last_seen DESC'),
    touchSession: db.prepare('UPDATE sessions SET last_seen=? WHERE id=?'),
    revokeSession: db.prepare('UPDATE sessions SET revoked=1 WHERE id=?'),
    revokeAllSessionRows: db.prepare('UPDATE sessions SET revoked=1 WHERE revoked=0'),
    revokeAllSessionRowsExcept: db.prepare('UPDATE sessions SET revoked=1 WHERE revoked=0 AND id<>?'),
    pruneSessions: db.prepare(`DELETE FROM sessions
      WHERE (expires_at IS NOT NULL AND expires_at < ?)
         OR (expires_at IS NULL AND last_seen < ?)`),
    insertRecoveryCode: db.prepare('INSERT OR REPLACE INTO recovery_codes (code_hash, created_at) VALUES (?, ?)'),
    countRecoveryCodes: db.prepare('SELECT COUNT(*) AS n FROM recovery_codes'),
    consumeRecoveryCode: db.prepare('DELETE FROM recovery_codes WHERE code_hash=?'),
    clearRecoveryCodes: db.prepare('DELETE FROM recovery_codes'),
  };

  const SELF_REG_COUNT_KEY = 'self_registered_count';
  const getSelfRegisteredCount = () => Number(getConfig(SELF_REG_COUNT_KEY) || 0);
  const bumpSelfRegisteredCount = () => {
    const n = getSelfRegisteredCount() + 1;
    setConfig(SELF_REG_COUNT_KEY, String(n));
    return n;
  };

  const genApiTokenPlain = () => 'diting_' + crypto.randomBytes(24).toString('hex');
  const genApiTokenId = () => 'tok_' + crypto.randomBytes(6).toString('hex');

  function apiTokenOut(r) {
    let agentIds = [];
    try { agentIds = JSON.parse(r.agent_ids || '[]'); } catch { agentIds = []; }
    return {
      id: r.id,
      name: r.name,
      scope: r.scope,
      agent_ids: Array.isArray(agentIds) ? agentIds : [],
      expires_at: r.expires_at,
      last_used_at: r.last_used_at,
      last_used_ip: r.last_used_ip,
      created_at: r.created_at,
      created_by: r.created_by,
      revoked: !!r.revoked
    };
  }

  function createApiToken(input) {
    const id = genApiTokenId();
    const token = genApiTokenPlain();
    const agentIds = Array.isArray(input.agentIds) ? input.agentIds.map(String).slice(0, 500) : [];
    stmts.insertApiToken.run({
      id,
      name: String(input.name || '').slice(0, 64),
      token_hash: hashToken(token),
      scope: input.scope === 'admin' ? 'admin' : 'readonly',
      agent_ids: JSON.stringify(agentIds),
      expires_at: Number(input.expiresAt) || 0,
      created_at: Date.now(),
      created_by: String(input.createdBy || '').slice(0, 64)
    });
    return { id, token };
  }

  const findApiTokenByHash = (hash) => {
    const r = stmts.getApiTokenByHash.get(hash);
    return r ? apiTokenOut(r) : null;
  };
  const getApiToken = (id) => {
    const r = stmts.getApiTokenById.get(id);
    return r ? apiTokenOut(r) : null;
  };
  const listApiTokens = () => stmts.listApiTokens.all().map(apiTokenOut);
  const revokeApiToken = (id) => stmts.revokeApiToken.run(id).changes > 0;

  const _apiTokenTouch = new Map();
  function touchApiToken(id, ip) {
    const now = Date.now();
    const last = _apiTokenTouch.get(id) || 0;
    if (now - last < 60 * 1000) return;
    if (_apiTokenTouch.size >= 10000) _apiTokenTouch.clear();
    _apiTokenTouch.set(id, now);
    try { stmts.touchApiToken.run(now, String(ip || '').slice(0, 64), id); } catch { /* 追踪失败不影响鉴权 */ }
  }

  const genSessionId = () => crypto.randomBytes(12).toString('hex');

  function createSessionRow({ id, admin, ip, ua, expiresAt, remember }) {
    const now = Date.now();
    const sid = id || genSessionId();
    stmts.insertSession.run({
      id: sid,
      admin: String(admin || 'admin').slice(0, 64),
      ip: String(ip || '').slice(0, 64),
      ua: String(ua || '').slice(0, 255),
      created_at: now,
      last_seen: now,
      expires_at: Number(expiresAt) > 0 ? Math.floor(Number(expiresAt)) : null,
      remember: remember ? 1 : 0
    });
    return sid;
  }

  const getSessionRow = (id) => stmts.getSessionRow.get(id) || null;
  const listSessions = () => stmts.listSessions.all();
  const revokeSession = (id) => stmts.revokeSession.run(id).changes > 0;
  const revokeAllSessionRows = () => stmts.revokeAllSessionRows.run().changes;
  const revokeAllSessionRowsExcept = (keepId) => stmts.revokeAllSessionRowsExcept.run(String(keepId || '')).changes;
  const pruneSessions = (nowMs, legacyBeforeMs) =>
    stmts.pruneSessions.run(Number(nowMs) || 0, Number(legacyBeforeMs) || 0).changes;

  const addRecoveryCode = (codeHash, createdAt) =>
    stmts.insertRecoveryCode.run(String(codeHash || ''), Number(createdAt) || Date.now()).changes > 0;
  const countRecoveryCodes = () => Number((stmts.countRecoveryCodes.get() || {}).n || 0);
  const consumeRecoveryCode = (codeHash) =>
    !!codeHash && stmts.consumeRecoveryCode.run(String(codeHash)).changes > 0;
  const clearRecoveryCodes = () => stmts.clearRecoveryCodes.run().changes;

  const _sessionTouch = new Map();
  function touchSession(id) {
    const now = Date.now();
    const last = _sessionTouch.get(id) || 0;
    if (now - last < 60 * 1000) return;
    if (_sessionTouch.size >= 10000) _sessionTouch.clear();
    _sessionTouch.set(id, now);
    try { stmts.touchSession.run(now, id); } catch { /* 忽略 */ }
  }

  const TWOFA_SECRET = 'admin_2fa_secret';
  const TWOFA_ENABLED = 'admin_2fa_enabled';
  const ADMIN_TOKEN_HASH = 'admin_token_hash';
  const ADMIN_PASSWORD_HASH = 'admin_password_hash';
  const LOGIN_GUARD_GLOBAL_KEY = 'login_guard_global';
  const SETUP_TOKEN_KEY = 'setup_token';
  const SETUP_TOKEN_CLEARED_KEY = 'setup_token_cleared';

  const get2FASecret = () => getConfig(TWOFA_SECRET);
  const is2FAEnabled = () => getConfig(TWOFA_ENABLED) === '1';
  const set2FASecret = (s) => setConfig(TWOFA_SECRET, s);
  const set2FAEnabled = (b) => setConfig(TWOFA_ENABLED, b ? '1' : '0');

  const getAdminTokenHash = () => getConfig(ADMIN_TOKEN_HASH) || '';
  const setAdminTokenHash = (h) => setConfig(ADMIN_TOKEN_HASH, String(h || ''));
  const setAdminTokenHashIfAbsent = (h) => setConfigIfAbsent(ADMIN_TOKEN_HASH, String(h || ''));
  const clearAdminTokenHash = () => deleteConfig(ADMIN_TOKEN_HASH);
  const getAdminPasswordHash = () => getConfig(ADMIN_PASSWORD_HASH) || '';
  const setAdminPasswordHash = (h) => setConfig(ADMIN_PASSWORD_HASH, String(h || ''));
  const clearAdminPasswordHash = () => deleteConfig(ADMIN_PASSWORD_HASH);
  const getLoginGuardGlobal = () => {
    try { return JSON.parse(getConfig(LOGIN_GUARD_GLOBAL_KEY) || 'null') || null; }
    catch { return null; }
  };
  const setLoginGuardGlobal = (rec) => setConfig(LOGIN_GUARD_GLOBAL_KEY, JSON.stringify(rec || null));
  const clearLoginGuardGlobal = () => deleteConfig(LOGIN_GUARD_GLOBAL_KEY);
  const getSetupToken = () => getConfig(SETUP_TOKEN_KEY) || '';
  const setSetupToken = (v) => setConfig(SETUP_TOKEN_KEY, String(v || ''));
  const clearSetupToken = () => deleteConfig(SETUP_TOKEN_KEY);
  const isSetupTokenCleared = () => getConfig(SETUP_TOKEN_CLEARED_KEY) === '1';
  const markSetupTokenCleared = () => setConfig(SETUP_TOKEN_CLEARED_KEY, '1');
  const unmarkSetupTokenCleared = () => deleteConfig(SETUP_TOKEN_CLEARED_KEY);

  return {
    getSelfRegisteredCount, bumpSelfRegisteredCount,
    createApiToken, findApiTokenByHash, getApiToken, listApiTokens, revokeApiToken, touchApiToken,
    createSessionRow, getSessionRow, listSessions, revokeSession, revokeAllSessionRows,
    revokeAllSessionRowsExcept, pruneSessions, touchSession,
    addRecoveryCode, countRecoveryCodes, consumeRecoveryCode, clearRecoveryCodes,
    get2FASecret, is2FAEnabled, set2FASecret, set2FAEnabled,
    getAdminTokenHash, setAdminTokenHash, setAdminTokenHashIfAbsent, clearAdminTokenHash,
    getAdminPasswordHash, setAdminPasswordHash, clearAdminPasswordHash,
    getLoginGuardGlobal, setLoginGuardGlobal, clearLoginGuardGlobal,
    getSetupToken, setSetupToken, clearSetupToken,
    isSetupTokenCleared, markSetupTokenCleared, unmarkSetupTokenCleared,
  };
};
