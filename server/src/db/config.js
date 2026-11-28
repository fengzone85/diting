'use strict';

module.exports = function createConfigStore(db) {
  const getStmt = db.prepare('SELECT value FROM admin_config WHERE key = ?');
  const setStmt = db.prepare('INSERT OR REPLACE INTO admin_config (key, value) VALUES (?, ?)');
  const setIfAbsentStmt = db.prepare('INSERT OR IGNORE INTO admin_config (key, value) VALUES (?, ?)');
  const deleteStmt = db.prepare('DELETE FROM admin_config WHERE key = ?');

  const getConfig = (k) => {
    const r = getStmt.get(k);
    return r ? r.value : null;
  };
  const setConfig = (k, v) => setStmt.run(k, String(v));
  const setConfigIfAbsent = (k, v) => setIfAbsentStmt.run(k, String(v)).changes > 0;
  const deleteConfig = (k) => deleteStmt.run(k).changes > 0;

  return { getConfig, setConfig, setConfigIfAbsent, deleteConfig };
};
