<script setup>
import { ref, computed } from 'vue';
import {
  Search,
  LayoutGrid,
  Grid3x3,
  Grid2x2,
  MonitorOff,
  Settings,
} from 'lucide-vue-next';
import MachineCard from './MachineCard.vue';
import { getMachineDisplayName } from '../utils/formatters';

const props = defineProps({
  machines: { type: Array, required: true },
  thumbTimestamps: { type: Object, default: () => ({}) },
  nowTick: { type: Number, required: true },
});

const emit = defineEmits(['open-machine', 'acknowledge', 'open-setup']);

const searchQuery = ref('');
const statusFilter = ref('ALL'); // 'ALL' | 'ONLINE' | 'DROPPED' | 'CRITICAL'
const gridSize = ref('standard'); // 'compact' | 'standard' | 'large'

const gridClass = computed(() => {
  if (gridSize.value === 'compact') {
    return 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5';
  }
  if (gridSize.value === 'large') {
    return 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3';
  }
  return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4';
});

const filteredMachines = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return props.machines.filter((m) => {
    const isCritical = m.status === 'DISCONNECTED' || Boolean(m.needs_ack) || Boolean(m.network_alert);
    const isDropped = !isCritical && m.status === 'DROPPED';

    if (statusFilter.value === 'ONLINE' && (isCritical || isDropped)) return false;
    if (statusFilter.value === 'DROPPED' && !isDropped) return false;
    if (statusFilter.value === 'CRITICAL' && !isCritical) return false;

    if (!q) return true;
    const hay = [
      getMachineDisplayName(m),
      m.hostname,
      m.ip_address,
      m.mac_address,
      m.active_window,
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });
});

const filterOptions = [
  { key: 'ALL', label: 'ทั้งหมด' },
  { key: 'ONLINE', label: 'Online' },
  { key: 'DROPPED', label: 'Dropped' },
  { key: 'CRITICAL', label: 'Critical / Ack' },
];
</script>

<template>
  <div class="mx-auto max-w-[1920px] px-4 py-4">
    <!-- Toolbar -->
    <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
      <!-- Search -->
      <div class="relative w-full max-w-xs">
        <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
        <input
          v-model="searchQuery"
          type="text"
          placeholder="ค้นหาชื่อเครื่อง, IP, MAC, หน้าต่าง..."
          class="w-full rounded-xl border border-slate-800 bg-slate-900 py-2 pl-9 pr-3 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
        />
      </div>

      <!-- Filters & Grid Size -->
      <div class="flex flex-wrap items-center gap-2">
        <div class="flex items-center rounded-xl border border-slate-800 bg-slate-900 p-1">
          <button
            v-for="opt in filterOptions"
            :key="opt.key"
            type="button"
            class="rounded-lg px-2.5 py-1 text-xs font-medium transition"
            :class="
              statusFilter === opt.key
                ? 'bg-sky-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            "
            @click="statusFilter = opt.key"
          >
            {{ opt.label }}
          </button>
        </div>

        <div class="hidden items-center rounded-xl border border-slate-800 bg-slate-900 p-1 sm:flex">
          <button
            type="button"
            class="rounded-lg p-1.5 transition"
            :class="gridSize === 'compact' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'"
            title="Compact (5 คอลัมน์)"
            @click="gridSize = 'compact'"
          >
            <Grid3x3 class="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            class="rounded-lg p-1.5 transition"
            :class="gridSize === 'standard' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'"
            title="Standard (4 คอลัมน์)"
            @click="gridSize = 'standard'"
          >
            <LayoutGrid class="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            class="rounded-lg p-1.5 transition"
            :class="gridSize === 'large' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'"
            title="Large (3 คอลัมน์)"
            @click="gridSize = 'large'"
          >
            <Grid2x2 class="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>

    <!-- Cards Grid -->
    <div v-if="filteredMachines.length > 0" class="grid gap-4" :class="gridClass">
      <MachineCard
        v-for="m in filteredMachines"
        :key="m.id"
        :machine="m"
        :thumb-ts="thumbTimestamps[m.id] || 0"
        :now-tick="nowTick"
        @open="emit('open-machine', $event)"
        @acknowledge="emit('acknowledge', $event)"
      />
    </div>

    <!-- Empty State -->
    <div
      v-else
      class="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 px-6 py-16 text-center"
    >
      <MonitorOff class="h-10 w-10 text-slate-600" />
      <h3 class="mt-3 text-base font-semibold text-slate-200">
        {{ machines.length === 0 ? 'ยังไม่มีเครื่องแข่งในรายชื่อ REGISTERED' : 'ไม่พบเครื่องที่ตรงกับตัวกรอง' }}
      </h3>
      <p class="mt-1 max-w-md text-xs text-slate-400">
        {{
          machines.length === 0
            ? 'เปิดหน้า Setup เพื่อจัดการเครื่องแข่งที่เชื่อมต่อ หรือกด Approve จากแถบเครื่องนอกระบบ'
            : 'ลองล้างคำค้นหาหรือเปลี่ยนตัวกรองสถานะ'
        }}
      </p>
      <button
        v-if="machines.length === 0"
        type="button"
        class="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500"
        @click="emit('open-setup')"
      >
        <Settings class="h-3.5 w-3.5" />
        ไปหน้าตั้งค่า
      </button>
    </div>
  </div>
</template>
