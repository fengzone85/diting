<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { adminApi } from '../../services/adminApi';
import { t } from '../../composables/useI18n';
import { useSettingsForm } from '../../composables/useSettingsForm';
import type { Billing } from '../../services/types';
import Loading from '../../components/ui/Loading.vue';
import ErrorMessage from '../../components/ui/ErrorMessage.vue';
import PageShell from '../../components/admin/PageShell.vue';
import BillingFxSettings from '../../components/admin/BillingFxSettings.vue';

const data = ref<Billing | null>(null);
const loading = ref(true);
const error = ref('');

// 资产汇率（手工录入或服务端每日自动拉取）：与「站点设置 · 资产与汇率」共用同一组件，
// 避免两处表单能力不一致（旧版这里只有手工输入，没有自动来源开关）。
const { local, saving, message, ready, save } = useSettingsForm();

async function loadBilling() {
  loading.value = true;
  try {
    data.value = await adminApi.billingOverview();
  } catch (e) {
    error.value = (e as Error).message || t('billing.loadFailed');
  } finally {
    loading.value = false;
  }
}

// 汇率保存后重新拉账单：总额/分组费用依赖折算结果。
async function saveRates(): Promise<boolean> {
  const ok = await save();
  await loadBilling();
  return ok;
}

onMounted(loadBilling);

function formatDate(days: number) {
  if (days <= 0) return t('billing.expired');
  if (days === 1) return t('billing.expireTomorrow');
  return t('billing.expireInDays', { n: days });
}
</script>

<template>
  <PageShell :title="t('billing.title')">
    <template #actions>
      <button
        :disabled="saving || !ready"
        class="rounded-lg bg-sky-500 px-5 py-2 text-sm font-medium text-white hover:bg-sky-400 disabled:opacity-50"
        @click="saveRates"
      >
        {{ saving ? t('settings.saving') : t('common.save') }}
      </button>
    </template>

    <template v-if="message" #banner>
      <div class="mt-3 rounded-lg border border-sky-500/30 bg-sky-500/10 p-2.5 text-sm text-sky-200">{{ message }}</div>
    </template>

    <Loading v-if="loading" />
    <ErrorMessage v-else-if="error" :message="error" />
    <div v-else-if="data" class="grid gap-6">
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div class="glass p-5">
          <p class="text-sm text-secondary">{{ t('billing.monthlyTotal') }}</p>
          <p class="mt-1 text-2xl font-semibold text-emerald-400">{{ data.currency }}{{ data.monthly_total.toFixed(2) }}</p>
        </div>
        <div class="glass p-5">
          <p class="text-sm text-secondary">{{ t('billing.agentCount') }}</p>
          <p class="mt-1 text-2xl font-semibold text-sky-400">{{ data.agent_count }}</p>
        </div>
        <div class="glass p-5">
          <p class="text-sm text-secondary">{{ t('billing.expire7d') }}</p>
          <p class="mt-1 text-2xl font-semibold" :class="data.expiring_soon.length ? 'text-amber-400' : 'text-slate-200'">{{ data.expiring_soon.length }}</p>
        </div>
      </div>

      <div class="glass p-5">
        <h2 class="mb-4 text-lg font-semibold">{{ t('billing.perGroupMonthly') }}</h2>
        <div v-if="!data.per_group.length" class="py-8 text-center text-sm text-muted">{{ t('billing.noGroupData') }}</div>
        <div v-else class="overflow-x-auto">
          <table class="w-full text-sm">
            <thead>
              <tr class="border-b border-slate-700 text-left text-secondary">
                <th class="py-2 font-medium">{{ t('billing.group') }}</th>
                <th class="py-2 font-medium text-right">{{ t('billing.monthlyAvg') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="g in data.per_group" :key="g.name" class="border-b border-slate-800">
                <td class="py-3">{{ g.name || t('billing.ungrouped') }}</td>
                <td class="py-3 text-right font-mono">{{ data.currency }}{{ g.cost.toFixed(2) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="glass p-5">
        <h2 class="mb-4 text-lg font-semibold">{{ t('billing.expiringSoon') }}</h2>
        <div v-if="!data.expiring_soon.length" class="py-8 text-center text-sm text-muted">{{ t('billing.noExpiring') }}</div>
        <div v-else class="overflow-x-auto">
          <table class="w-full text-sm">
            <thead>
              <tr class="border-b border-slate-700 text-left text-secondary">
                <th class="py-2 font-medium">{{ t('billing.machine') }}</th>
                <th class="py-2 font-medium">{{ t('billing.timeLeft') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="a in data.expiring_soon" :key="a.id" class="border-b border-slate-800">
                <td class="py-3">
                  <router-link :to="`/admin/agents/${encodeURIComponent(a.id)}`" class="text-sky-400 hover:underline">{{ a.name }}</router-link>
                </td>
                <td class="py-3">
                  <span :class="a.days_left <= 3 ? 'text-rose-400' : 'text-amber-400'">{{ formatDate(a.days_left) }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- 资产与汇率：手工或服务端每日自动拉取（与 /admin/site/billing 共用同一组件） -->
    <div class="glass mt-6 p-5">
      <BillingFxSettings
        v-if="local.ui.billing"
        v-model:billing="local.ui.billing"
        :ensure-saved="saveRates"
      />
    </div>
  </PageShell>
</template>