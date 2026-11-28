'use strict';

module.exports = function createArtifactsStore(db) {
  const artifactOut = (r) => (r ? {
    id: r.id,
    sha256: r.sha256,
    platform: r.platform,
    filename: r.filename,
    size: r.size,
    source_note: r.source_note || '',
    created_at: r.created_at
  } : null);

  const distributionOut = (r) => (r ? {
    pkg_id: r.pkg_id,
    platform: r.platform,
    source_kind: r.source_kind,
    source_ref: r.source_ref || '',
    sha256: r.sha256 || '',
    filename: r.filename,
    size: r.size,
    kind: r.kind,
    expires_at: r.expires_at,
    created_at: r.created_at
  } : null);

  const listAgentArtifacts = () =>
    db.prepare('SELECT * FROM agent_artifacts ORDER BY created_at DESC').all().map(artifactOut);

  const getAgentArtifact = (id) =>
    artifactOut(db.prepare('SELECT * FROM agent_artifacts WHERE id = ?').get(String(id)));

  const getAgentArtifactBySha = (sha) =>
    artifactOut(db.prepare('SELECT * FROM agent_artifacts WHERE sha256 = ?').get(String(sha)));

  function insertAgentArtifact(row) {
    db.prepare(`INSERT INTO agent_artifacts (id, sha256, platform, filename, size, source_note, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(String(row.id), String(row.sha256), String(row.platform), String(row.filename),
        Number(row.size) || 0, String(row.source_note || ''), Number(row.created_at) || Date.now());
    return getAgentArtifact(row.id);
  }

  const deleteAgentArtifact = (id) =>
    db.prepare('DELETE FROM agent_artifacts WHERE id = ?').run(String(id)).changes > 0;

  function insertAgentDistribution(row) {
    db.prepare(`INSERT INTO agent_distributions
                (pkg_id, platform, source_kind, source_ref, sha256, filename, size, kind, expires_at, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(String(row.pkg_id), String(row.platform), String(row.source_kind), String(row.source_ref || ''),
        String(row.sha256 || ''), String(row.filename), Number(row.size) || 0, String(row.kind),
        Number(row.expires_at) || 0, Number(row.created_at) || Date.now());
    return getAgentDistribution(row.pkg_id);
  }

  const getAgentDistribution = (pkgId) =>
    distributionOut(db.prepare('SELECT * FROM agent_distributions WHERE pkg_id = ?').get(String(pkgId)));

  const listExpiredDistributions = (cutoff) =>
    db.prepare('SELECT filename FROM agent_distributions WHERE expires_at < ?').all(Number(cutoff));

  const pruneAgentDistributions = (now = Date.now()) =>
    db.prepare('DELETE FROM agent_distributions WHERE expires_at < ?').run(Number(now)).changes;

  return {
    listAgentArtifacts, getAgentArtifact, getAgentArtifactBySha, insertAgentArtifact, deleteAgentArtifact,
    insertAgentDistribution, getAgentDistribution, listExpiredDistributions, pruneAgentDistributions,
  };
};
