// 后台节点详情·历史趋势（2026-12-09 从 AgentDetailView.vue 拆出，行为原样搬移）。
import { ref, type ComputedRef } from 'vue';
import { adminApi } from '../services/adminApi';
import { t } from './useI18n';
import type { ChartPoint } from '../services/types';
import { metricRowsToTrends } from '../utils/agentAdmin';

export type TrendRange = '1h' | '6h' | '24h' | '7d' | '30d';

export function useAgentTrends(agentId: ComputedRef<string>) {
  const chartRange = ref<TrendRange>('6h');
  const cpuTrend = ref<ChartPoint[]>([]);
  const memTrend = ref<ChartPoint[]>([]);
  const netTrend = ref<ChartPoint[]>([]);
  const chartError = ref('');

  async function loadMetrics() {
    chartError.value = '';
    try {
      const rows = await adminApi.metrics(agentId.value, chartRange.value);
      const trends = metricRowsToTrends(rows);
      cpuTrend.value = trends.cpu;
      memTrend.value = trends.mem;
      netTrend.value = trends.net;
    } catch (e) {
      chartError.value = t('agent.trendFailed', { msg: (e as Error).message || t('common.unknownError') });
    }
  }

  async function changeRange(r: TrendRange) {
    chartRange.value = r;
    await loadMetrics();
  }

  return { chartRange, cpuTrend, memTrend, netTrend, chartError, loadMetrics, changeRange };
}
