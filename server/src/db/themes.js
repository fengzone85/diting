'use strict';

const crypto = require('crypto');

const OFFICIAL_THEME_MARKET = {
  id: 'official',
  name: 'Diting Official',
  url: 'https://raw.githubusercontent.com/fengzone85/diting-theme-market/main/v1.json',
  enabled: false
};

module.exports = function createThemesStore(db, { getConfig, setConfig }) {
  const genThemeSourceId = () => 'src_' + crypto.randomBytes(6).toString('hex');
  const marketSourceOut = (r) => ({
    id: r.id, name: r.name, url: r.url, enabled: !!r.enabled,
    created_at: r.created_at, updated_at: r.updated_at
  });

  const listThemeMarketSources = () =>
    db.prepare('SELECT * FROM theme_market_sources ORDER BY created_at ASC').all().map(marketSourceOut);

  const getThemeMarketSource = (id) => {
    const r = db.prepare('SELECT * FROM theme_market_sources WHERE id = ?').get(String(id));
    return r ? marketSourceOut(r) : null;
  };

  function createThemeMarketSource({ name, url, enabled = true }) {
    const now = Date.now();
    const existing = db.prepare('SELECT * FROM theme_market_sources WHERE url = ?').get(String(url));
    if (existing) return marketSourceOut(existing);
    const id = genThemeSourceId();
    db.prepare(`INSERT INTO theme_market_sources (id, name, url, enabled, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)`)
      .run(id, String(name).slice(0, 64), String(url), enabled ? 1 : 0, now, now);
    return getThemeMarketSource(id);
  }

  function updateThemeMarketSource(id, patch = {}) {
    const cur = getThemeMarketSource(id);
    if (!cur) return null;
    const next = {
      name: patch.name !== undefined ? String(patch.name).slice(0, 64) : cur.name,
      url: patch.url !== undefined ? String(patch.url) : cur.url,
      enabled: patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : (cur.enabled ? 1 : 0)
    };
    db.prepare('UPDATE theme_market_sources SET name = ?, url = ?, enabled = ?, updated_at = ? WHERE id = ?')
      .run(next.name, next.url, next.enabled, Date.now(), String(id));
    return getThemeMarketSource(id);
  }

  const deleteThemeMarketSource = (id) =>
    db.prepare('DELETE FROM theme_market_sources WHERE id = ?').run(String(id)).changes > 0;

  function seedThemeMarketSources() {
    try {
      const now = Date.now();
      db.prepare(`INSERT OR IGNORE INTO theme_market_sources (id, name, url, enabled, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?, ?)`)
        .run(OFFICIAL_THEME_MARKET.id, OFFICIAL_THEME_MARKET.name, OFFICIAL_THEME_MARKET.url,
          OFFICIAL_THEME_MARKET.enabled ? 1 : 0, now, now);
    } catch {}
  }

  const THEME_CONFIG_PREFIX = 'theme_config_';
  const getThemeConfig = (short) => {
    try { return JSON.parse(getConfig(THEME_CONFIG_PREFIX + String(short)) || '{}') || {}; }
    catch { return {}; }
  };
  const setThemeConfig = (short, obj) => setConfig(THEME_CONFIG_PREFIX + String(short), JSON.stringify(obj || {}));
  const deleteThemeConfig = (short) =>
    db.prepare('DELETE FROM admin_config WHERE key = ?').run(THEME_CONFIG_PREFIX + String(short)).changes > 0;

  seedThemeMarketSources();

  return {
    listThemeMarketSources, getThemeMarketSource, createThemeMarketSource, updateThemeMarketSource,
    deleteThemeMarketSource, OFFICIAL_THEME_MARKET,
    getThemeConfig, setThemeConfig, deleteThemeConfig,
  };
};
