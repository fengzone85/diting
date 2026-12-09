// 首页分组 / 快捷统计 / 筛选 / 布局偏好（2026-12-09 从 HomeView.vue 拆出，逻辑原样搬移）。
// 注意：selectedGroup / offlineLast / listCols 是**组件本地 ref**（不在 useApp 单例里），
// 因此本 composable 只允许在 HomeView 中调用一次；HomeToolbar 通过 props/emit 使用这些状态。
import { computed, ref, watch } from 'vue';
import { useApp } from './useApp';
import { useI18n } from './useI18n';
import type { Agent } from '../services/types';

export type QuickStat = {
  key: string;
  label: string;
  count: number;
  value?: string;        // 有值则显示它（金额类），否则显示 count
  title?: string;        // 悬浮提示，多币种明细
  filterable?: boolean;  // false = 纯展示，不参与节点筛选
};

export function useHomeFilters() {
  const { state, visibleAgents, groupedAgents, isFavoriteNode } = useApp();
  const { t } = useI18n();

  function groupOrder(groups: Record<string, Agent[]>) {
    return Object.keys(groups).sort((a, b) => a.localeCompare(b));
  }

  // 卡片尺寸 → 网格列数（2026-10-21：档位此前在 ≥1280px 下 3/4 名同列数，现改为 3/4/5/6 递进）
  const cardSizeClass = computed(() => {
    const size = (state.meta?.card_size as string) || 'comfortable';
    return {
      'grid-cols-1 md:grid-cols-2 lg:grid-cols-3': size === 'large',
      'grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4': size === 'comfortable',
      'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5': size === 'compact',
      'grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6': size === 'mini',
    };
  });

  // 卡片单卡最大宽度也随档位变化：卡片组件里写死的 max-width:330/360px 会让
  // large 档在 ≥1280px 下只比 comfortable 宽一点点，并在单元格右侧留白。
  const cardMaxWidth = computed(() => {
    const size = (state.meta?.card_size as string) || 'comfortable';
    const map: Record<string, string> = { mini: '340px', compact: '380px', comfortable: '420px', large: '520px' };
    return map[size] || map.comfortable;
  });

  // 分组 Tabs（2026-11-11）：原先按组分段铺开，组内数量差异大（1 台 / 十几台）会在每组
  // 末尾留下「小尾巴」，首页整体错落。改为单一网格 + Tabs 过滤：任意时刻只有一张网格，
  // 列数仍由 cardSizeClass 决定（comfortable 档 ≥1280px 即一行四个）。
  // 2026-12-05：定义上移到 overviewCards 之前 —— 顶部卡要跟随分组（scopedAgents）。
  const GROUP_STORAGE_KEY = 'diting-group';
  const selectedGroup = ref<string>(localStorage.getItem(GROUP_STORAGE_KEY) || 'all');
  function setGroup(key: string) {
    selectedGroup.value = key;
    localStorage.setItem(GROUP_STORAGE_KEY, key);
  }

  // 顶部卡与快捷统计卡的数据域（2026-12-05，对齐上游 HomeView 的 :nodes="groupNodeList"）。
  // 上游小卡片跟随分组切换；diting 此前固定用 state.agents（全部节点），
  // 切到某分组后顶部卡仍显示全量，用户会以为没更新。
  // 口径：只跟随「分组」这一导航维度，**不跟随**搜索词与快捷筛选（否则每敲一个字符卡片就跳）。
  const scopedAgents = computed(() => {
    const ags = state.agents;
    if (selectedGroup.value === 'all') return ags;
    return ags.filter((a) => (a.group || a.grp || '默认分组') === selectedGroup.value);
  });

  const quickFilters = computed<QuickStat[]>(() => {
    // 语义（2026-12-05）：「**当前分组内**的节点数」，不随自身点击（activeQuick）变化 ——
    // 点击它只筛选下方列表，卡片数字不动。与顶部卡「只跟随分组」口径一致。
    const ags = scopedAgents.value;
    return [
      { key: 'fav', label: t('public.favorites'), count: ags.filter((a) => isFavoriteNode(a.id)).length },
      { key: 'total', label: t('public.totalAgents'), count: ags.length },
      { key: 'offline', label: t('public.offline'), count: ags.filter((a) => !a.online).length },
      { key: 'highload', label: t('public.highLoad'), count: ags.filter((a) => (a.cpu_percent ?? a.cpu ?? 0) >= 80).length },
      { key: 'expiring', label: t('public.expiring'), count: ags.filter((a) => a.expire_at && new Date(a.expire_at).getTime() - Date.now() < 30 * 864e5).length },
    ];
  });
  const activeQuick = ref<string | null>(null);
  function onQuickClick(q: QuickStat) {
    if (q.filterable === false) return;
    activeQuick.value = activeQuick.value === q.key ? null : q.key;
  }

  // 列表模式形态：横排 1 列（全列宽行）/ 横排 2 列（精简行，2xl 屏并排两列）
  // 离线节点后置（访客偏好，默认关；开启后在线整体在前，组内仍保持拖拽顺序）
  const offlineLast = ref(localStorage.getItem('diting-offline-last') === '1');
  function toggleOfflineLast() {
    offlineLast.value = !offlineLast.value;
    localStorage.setItem('diting-offline-last', offlineLast.value ? '1' : '0');
  }
  const listCols = ref<1 | 2>(localStorage.getItem('diting-list-cols') === '2' ? 2 : 1);
  function setListCols(n: 1 | 2) {
    listCols.value = n;
    localStorage.setItem('diting-list-cols', String(n));
  }

  const filteredAgents = computed(() => {
    if (activeQuick.value === 'fav') return visibleAgents.value.filter((a) => isFavoriteNode(a.id));
    if (!activeQuick.value || activeQuick.value === 'total') return visibleAgents.value;
    const ags = visibleAgents.value;
    if (activeQuick.value === 'offline') return ags.filter((a) => !a.online);
    if (activeQuick.value === 'highload') return ags.filter((a) => (a.cpu_percent ?? a.cpu ?? 0) >= 80);
    if (activeQuick.value === 'expiring') return ags.filter((a) => a.expire_at && new Date(a.expire_at).getTime() - Date.now() < 30 * 864e5);
    return ags;
  });

  // 计数按「当前搜索 / 快捷筛选后可见数」统计：点进去能看到多少台就显示多少台。
  const groupTabs = computed(() => {
    const counts = new Map<string, number>();
    for (const a of filteredAgents.value) {
      const g = a.group || a.grp || '默认分组';
      counts.set(g, (counts.get(g) || 0) + 1);
    }
    return [
      { key: 'all', label: t('public.allGroups'), count: filteredAgents.value.length },
      ...groupOrder(groupedAgents.value).map((g) => ({ key: g, label: g, count: counts.get(g) || 0 })),
    ];
  });
  // 组被删除 / 改名，或当前筛选下该组不再有节点时回到「全部」，避免停在空标签上。
  watch(groupTabs, (tabs) => {
    if (selectedGroup.value !== 'all' && !tabs.some((x) => x.key === selectedGroup.value)) {
      selectedGroup.value = 'all';
    }
  });
  const groupFilteredAgents = computed(() => {
    const base = selectedGroup.value === 'all'
      ? filteredAgents.value
      : filteredAgents.value.filter((a) => (a.group || a.grp || '默认分组') === selectedGroup.value);
    if (!offlineLast.value) return base;
    // 稳定分区：在线在前、离线整体后移（组内仍保持用户拖拽的顺序）
    return [...base.filter((a) => a.online), ...base.filter((a) => !a.online)];
  });

  return {
    selectedGroup,
    setGroup,
    scopedAgents,
    quickFilters,
    activeQuick,
    onQuickClick,
    filteredAgents,
    groupTabs,
    groupFilteredAgents,
    offlineLast,
    toggleOfflineLast,
    listCols,
    setListCols,
    cardSizeClass,
    cardMaxWidth,
  };
}
