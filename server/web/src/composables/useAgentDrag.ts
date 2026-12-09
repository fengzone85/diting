// 首页节点拖拽排序（2026-12-09 从 HomeView.vue 拆出，逻辑原样搬移）。
// 拖拽只调整 visibleAgents 的显示顺序，写回仍走 useApp 的 reorderAgents（localStorage + 服务端）。
import { ref } from 'vue';
import { useApp } from './useApp';
import type { Agent } from '../services/types';

export function useAgentDrag() {
  const { visibleAgents, reorderAgents } = useApp();

  const dragId = ref<string | null>(null);
  const dragOverId = ref<string | null>(null);

  function onDragStart(agent: Agent, e: DragEvent) {
    dragId.value = agent.id;
    (e.dataTransfer as DataTransfer).effectAllowed = 'move';
    try {
      (e.dataTransfer as DataTransfer).setData('text/plain', agent.id);
    } catch {}
  }
  function onDragEnd() {
    dragId.value = null;
    dragOverId.value = null;
  }
  function onDragOver(agent: Agent, e: DragEvent) {
    e.preventDefault();
    if (!dragId.value || dragId.value === agent.id) return;
    dragOverId.value = agent.id;
  }
  function onDrop(target: Agent, e: DragEvent) {
    e.preventDefault();
    if (!dragId.value || dragId.value === target.id) return;
    const ids = visibleAgents.value.map((a) => a.id);
    const from = ids.indexOf(dragId.value);
    const to = ids.indexOf(target.id);
    if (from < 0 || to < 0) return;
    ids.splice(from, 1);
    ids.splice(to, 0, dragId.value);
    reorderAgents(ids);
    dragId.value = null;
    dragOverId.value = null;
  }

  return { dragId, dragOverId, onDragStart, onDragEnd, onDragOver, onDrop };
}
