import { api } from './api';
import type { Agent, Overview, Sparklines, Probes, ProbesDetailed, OnlineHistory, PublicMeta } from './types';

// agent 快照的 probes 是 JSON 字符串 `{"目标":{ts,ms,ok,loss}}`（单对象），解析后返回对象形态
function parseProbes(raw: unknown): Record<string, { ts?: number; ms?: number; ok?: boolean; loss?: number }> {
  if (raw && typeof raw !== 'object') {
    try {
      return JSON.parse(raw as string);
    } catch {
      return {};
    }
  }
  return (raw as Record<string, { ts?: number; ms?: number; ok?: boolean; loss?: number }>) || {};
}

export const publicApi = {
  overview: () => api.get<Overview>('/api/public/overview'),
  agents: async () => {
    const list = await api.get<Agent[]>('/api/public/agents');
    return list.map((a) => ({ ...a, probes: parseProbes(a.probes) }));
  },
  sparklines: (id?: string, range?: string, custom?: { start?: string; end?: string }) => {
    const params = new URLSearchParams();
    if (id) params.set('id', id);
    if (range) params.set('range', range);
    if (custom?.start) params.set('start', custom.start);
    if (custom?.end) params.set('end', custom.end);
    const qs = params.toString();
    return api.get<Sparklines>(`/api/public/agents/sparklines${qs ? `?${qs}` : ''}`);
  },
  probes: (id: string, range?: string, maxPoints?: number) =>
    api.get<Probes>(`/api/public/agents/${encodeURIComponent(id)}/probes${range ? `?range=${encodeURIComponent(range)}` : ''}${maxPoints ? `&max_points=${maxPoints}` : ''}`),
  // F4：一次请求同时拿延迟序列与可用率/证书元信息（详情页只在这里用）。
  probesDetailed: (id: string, range?: string, maxPoints?: number, custom?: { start?: string; end?: string }) => {
    const params = new URLSearchParams();
    if (range) params.set('range', range);
    if (maxPoints) params.set('max_points', String(maxPoints));
    if (custom?.start) params.set('start', custom.start);
    if (custom?.end) params.set('end', custom.end);
    params.set('availability', '1');
    return api.get<ProbesDetailed>(`/api/public/agents/${encodeURIComponent(id)}/probes?${params.toString()}`);
  },
  // F7：在线率卡（daily 热力条 + 最近停机）、节点卡 30 天在线率
  onlineHistory: (id: string, days = 30) =>
    api.get<OnlineHistory>(`/api/public/agents/${encodeURIComponent(id)}/online-history?days=${days}`),
  // 磁盘耗尽预测专用（2026-12-05）：只回 disk_used / disk_total 两列 + 60 点降采样。
  // 预测是首末两点线性外推，不需要 sparklines 的其余 13 列；走这个端点把 30d 窗口的
  // 传输量从 ~307KB 降到 ~5.7KB，且首末点由服务端 applyEdges 用明细行覆盖，ETA 不变。
  diskTrend: (id: string, days = 30, maxPoints?: number) => {
    const params = new URLSearchParams({ days: String(days) });
    if (maxPoints) params.set('max_points', String(maxPoints));
    return api.get<{ agent_id: string; since: number; days: number; points: number; rows: { ts: number; disk_used?: number; disk_total?: number }[] }>(
      `/api/public/agents/${encodeURIComponent(id)}/disk-trend?${params.toString()}`,
    );
  },
  meta: () => api.get<PublicMeta>('/api/public/meta'),
  // 版本/构建时间/commit hash：页脚公开展示（2026-10-21 用户指定放开匿名完整版本）
  version: () => api.get<{
    version?: string;
    build_time?: string;
    hash?: string;
    /** S5.3-4：受控端最新 Release tag（6h 缓存；null = 未知/上游不可达） */
    agent_latest?: string | null;
    data?: { version?: string; build_time?: string; hash?: string; agent_latest?: string | null };
  }>('/api/version'),
  visitor: () => api.get<{ ip: string; browser: string; ua: string }>('/api/public/visitor'),
  saveOrder: (order: string[]) => api.post<{ ok: boolean }>('/api/public/order', { order }),
};
