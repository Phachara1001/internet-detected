<script setup>
import { ref, watch } from 'vue';
import { X, Globe, Search, RefreshCw } from 'lucide-vue-next';
import { formatTime } from '../utils/formatters';

const props = defineProps({
  open: { type: Boolean, default: false },
  dnsStatus: { type: Object, required: true },
  logs: { type: Array, required: true },
});

const emit = defineEmits(['close', 'refresh']);

const search = ref('');

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      emit('refresh', search.value.trim());
    }
  }
);
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div class="absolute inset-0 bg-slate-950/80 backdrop-blur-sm" @click="emit('close')" />

      <div
        class="relative z-10 flex h-[82vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
      >
        <div class="flex items-center justify-between border-b border-slate-800 bg-slate-950/80 px-5 py-4">
          <div class="flex items-center gap-2.5">
            <Globe class="h-5 w-5 text-sky-400" />
            <div>
              <h2 class="text-base font-bold text-slate-100">Local DNS Logger (ทั้งวง LAN)</h2>
              <p class="text-xs text-slate-400">
                <span :class="dnsStatus.running ? 'text-emerald-300' : 'text-amber-300'">
                  {{ dnsStatus.running ? 'RUNNING' : 'STANDBY' }}
                </span>
                <span v-if="dnsStatus.bindIp"> · {{ dnsStatus.bindIp }}:{{ dnsStatus.port }}</span>
                <span> · Upstream: {{ dnsStatus.upstreamDns }}</span>
                <span> · Cache: {{ dnsStatus.cacheSize || 0 }}</span>
                <span> · Queries: {{ dnsStatus.queryCount || 0 }}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            @click="emit('close')"
          >
            <X class="h-5 w-5" />
          </button>
        </div>

        <div
          v-if="dnsStatus.error"
          class="border-b border-rose-500/30 bg-rose-950/40 px-5 py-2 text-xs text-rose-200"
        >
          Error: {{ dnsStatus.error }}
        </div>

        <div class="flex items-center gap-2 border-b border-slate-800 px-5 py-3">
          <div class="relative flex-1 max-w-sm">
            <Search class="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              v-model="search"
              type="text"
              placeholder="ค้นหา Domain หรือ Client IP..."
              class="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              @keydown.enter="emit('refresh', search.trim())"
            />
          </div>
          <button
            type="button"
            class="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
            @click="emit('refresh', search.trim())"
          >
            <RefreshCw class="h-3.5 w-3.5" />
            รีเฟรช
          </button>
        </div>

        <div class="flex-1 overflow-y-auto">
          <table class="min-w-full divide-y divide-slate-800 text-xs">
            <thead class="sticky top-0 bg-slate-950 text-[11px] uppercase tracking-wider text-slate-400">
              <tr>
                <th class="px-4 py-2.5 text-left">เวลา</th>
                <th class="px-4 py-2.5 text-left">Client IP</th>
                <th class="px-4 py-2.5 text-left">Domain</th>
                <th class="px-4 py-2.5 text-left">Type</th>
                <th class="px-4 py-2.5 text-left">Resolved IPs</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800/70">
              <tr v-if="logs.length === 0">
                <td colspan="5" class="py-12 text-center text-slate-500">
                  ยังไม่มีบันทึก DNS Query
                </td>
              </tr>
              <tr v-for="item in logs" :key="item.id" class="hover:bg-slate-800/40">
                <td class="whitespace-nowrap px-4 py-2 font-mono text-slate-400">
                  {{ formatTime(item.timestamp) }}
                </td>
                <td class="whitespace-nowrap px-4 py-2 font-mono text-slate-200">
                  {{ item.client_ip }}
                  <span v-if="item.machine_name" class="ml-1 text-slate-500">({{ item.machine_name }})</span>
                </td>
                <td class="px-4 py-2 font-mono font-medium text-sky-300">{{ item.domain }}</td>
                <td class="px-4 py-2 font-mono text-slate-400">{{ item.query_type }}</td>
                <td class="px-4 py-2 font-mono text-slate-300">{{ item.resolved_ips || '-' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </Teleport>
</template>
