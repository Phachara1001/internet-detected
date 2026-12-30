<script setup>
import { ref, computed, watch, onBeforeUnmount } from 'vue';
import {
  X,
  Monitor,
  Activity,
  GitBranch,
  Globe,
  ShieldAlert,
  Play,
  Square,
  RefreshCw,
  Search,
  Check,
  Edit3,
  Save,
  ArrowDown,
  ArrowUp,
} from 'lucide-vue-next';
import { api } from '../services/api';
import {
  formatBytes,
  formatTime,
  formatDateTime,
  getMachineDisplayName,
} from '../utils/formatters';

const props = defineProps({
  machine: { type: Object, default: null },
  socket: { type: Object, default: null },
});

const emit = defineEmits(['close', 'acknowledge', 'rename']);

const activeTab = ref('screen'); // 'screen' | 'traffic' | 'git' | 'dns' | 'connections'
const liveViewActive = ref(false);
const liveFrame = ref(null); // { base64, width, height, activeWindow, updatedAt }
const snapshotTs = ref(Date.now());
const snapshotError = ref(false);

// Rename inline state
const editingName = ref(false);
const draftName = ref('');

// Logs state
const loadingLogs = ref(false);
const windowLogs = ref([]);
const trafficLogs = ref([]);
const gitLogs = ref([]);
const dnsLogs = ref([]);
const connectionLogs = ref([]);

// Filters
const trafficMinBytes = ref(0);
const trafficCustomKb = ref('');
const trafficSearch = ref('');
const gitType = ref('all'); // 'all' | 'remote' | 'local'
const dnsSearch = ref('');
const connEventFilter = ref('');

let activeMachineId = null;

const tabs = [
  { key: 'screen', label: 'Live Screen & Windows', icon: Monitor },
  { key: 'traffic', label: 'Traffic Inspector', icon: Activity },
  { key: 'git', label: 'Git Activity Log', icon: GitBranch },
  { key: 'dns', label: 'DNS / URLs', icon: Globe },
  { key: 'connections', label: 'Connection & Alerts', icon: ShieldAlert },
];

const sizePresets = [
  { label: 'ทั้งหมด', bytes: 0 },
  { label: '> 100 KB', bytes: 100 * 1024 },
  { label: '> 500 KB', bytes: 500 * 1024 },
  { label: '> 1 MB', bytes: 1024 * 1024 },
  { label: '> 5 MB', bytes: 5 * 1024 * 1024 },
];

const currentScreenSrc = computed(() => {
  if (liveFrame.value?.base64) {
    return `data:image/jpeg;base64,${liveFrame.value.base64}`;
  }
  if (!props.machine) return '';
  return `/api/machines/${props.machine.id}/screenshot?t=${snapshotTs.value}`;
});

function onScreenshotFrame(payload) {
  if (!props.machine || Number(payload?.machineId) !== Number(props.machine.id)) return;
  liveFrame.value = payload;
  snapshotError.value = false;
}

function onTrafficNew(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return;
  const minB = getEffectiveMinBytes();
  const q = trafficSearch.value.trim().toLowerCase();
  const filtered = entries.filter((e) => {
    const total = (Number(e.bytes_download) || 0) + (Number(e.bytes_upload) || 0);
    if (minB > 0 && total < minB) return false;
    if (q) {
      const hay = `${e.process_name} ${e.remote_ip} ${e.domain}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  if (filtered.length > 0) {
    trafficLogs.value = [...filtered.reverse(), ...trafficLogs.value].slice(0, 300);
  }
}

function onGitNew(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return;
  const filtered = entries.filter((e) => {
    if (gitType.value === 'remote') return Number(e.is_remote) === 1;
    if (gitType.value === 'local') return Number(e.is_remote) === 0;
    return true;
  });
  if (filtered.length > 0) {
    gitLogs.value = [...filtered.reverse(), ...gitLogs.value].slice(0, 300);
  }
}

function onDnsNew(log) {
  if (!log) return;
  const q = dnsSearch.value.trim().toLowerCase();
  if (q && !`${log.domain} ${log.resolved_ips}`.toLowerCase().includes(q)) return;
  dnsLogs.value = [log, ...dnsLogs.value].slice(0, 300);
}

function onConnectionNew(log) {
  if (!log) return;
  if (connEventFilter.value && log.event_type !== connEventFilter.value) return;
  connectionLogs.value = [log, ...connectionLogs.value].slice(0, 300);
}

function onWindowNew(log) {
  if (!log) return;
  windowLogs.value = [log, ...windowLogs.value].slice(0, 200);
}

function detachSocket(machineId) {
  const s = props.socket;
  if (!s) return;
  if (machineId) {
    if (liveViewActive.value) {
      s.emit('liveview:stop', { machineId });
    }
    s.emit('inspector:leave', { machineId });
  }
  s.off('screenshot:frame', onScreenshotFrame);
  s.off('traffic:new', onTrafficNew);
  s.off('git:new', onGitNew);
  s.off('dns:new', onDnsNew);
  s.off('connection:new', onConnectionNew);
  s.off('window:new', onWindowNew);
  liveViewActive.value = false;
}

function attachSocket(machineId) {
  const s = props.socket;
  if (!s || !machineId) return;
  s.emit('inspector:join', { machineId });
  s.on('screenshot:frame', onScreenshotFrame);
  s.on('traffic:new', onTrafficNew);
  s.on('git:new', onGitNew);
  s.on('dns:new', onDnsNew);
  s.on('connection:new', onConnectionNew);
  s.on('window:new', onWindowNew);
}

function toggleLiveView() {
  if (!props.machine || !props.socket) return;
  if (liveViewActive.value) {
    props.socket.emit('liveview:stop', { machineId: props.machine.id });
    liveViewActive.value = false;
  } else {
    props.socket.emit('liveview:start', { machineId: props.machine.id });
    liveViewActive.value = true;
  }
}

function getEffectiveMinBytes() {
  const custom = Number(trafficCustomKb.value);
  if (trafficCustomKb.value !== '' && Number.isFinite(custom) && custom > 0) {
    return Math.round(custom * 1024);
  }
  return trafficMinBytes.value;
}

function selectSizePreset(bytes) {
  trafficMinBytes.value = bytes;
  trafficCustomKb.value = '';
  loadTrafficLogs();
}

async function loadTrafficLogs() {
  if (!props.machine) return;
  const res = await api.getTrafficLogs(props.machine.id, {
    limit: 250,
    minBytes: getEffectiveMinBytes() || undefined,
    search: trafficSearch.value.trim() || undefined,
  });
  trafficLogs.value = res.logs || [];
}

async function loadGitLogs() {
  if (!props.machine) return;
  const res = await api.getGitLogs(props.machine.id, {
    limit: 250,
    type: gitType.value,
  });
  gitLogs.value = res.logs || [];
}

async function loadDnsLogs() {
  if (!props.machine) return;
  const res = await api.getMachineDnsLogs(props.machine.id, {
    limit: 250,
    search: dnsSearch.value.trim() || undefined,
  });
  dnsLogs.value = res.logs || [];
}

async function loadConnectionLogs() {
  if (!props.machine) return;
  const res = await api.getConnectionLogs(props.machine.id, {
    limit: 250,
    eventType: connEventFilter.value || undefined,
  });
  connectionLogs.value = res.logs || [];
}

async function loadWindowLogs() {
  if (!props.machine) return;
  const res = await api.getWindowLogs(props.machine.id, { limit: 150 });
  windowLogs.value = res.logs || [];
}

async function loadAllLogs() {
  if (!props.machine) return;
  loadingLogs.value = true;
  try {
    await Promise.all([
      loadWindowLogs(),
      loadTrafficLogs(),
      loadGitLogs(),
      loadDnsLogs(),
      loadConnectionLogs(),
    ]);
  } finally {
    loadingLogs.value = false;
  }
}

function startEditName() {
  if (!props.machine) return;
  draftName.value = props.machine.custom_name || '';
  editingName.value = true;
}

function saveEditName() {
  if (!props.machine) return;
  emit('rename', props.machine.id, draftName.value.trim());
  editingName.value = false;
}

function connBadgeClass(eventType) {
  switch (eventType) {
    case 'CONNECT':
      return 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30';
    case 'DROP':
      return 'bg-amber-500/15 text-amber-300 ring-amber-500/30';
    case 'DISCONNECT':
      return 'bg-rose-500/15 text-rose-300 ring-rose-500/40';
    case 'NETWORK_CHANGE':
      return 'bg-fuchsia-500/15 text-fuchsia-300 ring-fuchsia-500/40';
    default:
      return 'bg-slate-800 text-slate-300 ring-slate-700';
  }
}

watch(
  () => props.machine?.id,
  (newId) => {
    if (activeMachineId && activeMachineId !== newId) {
      detachSocket(activeMachineId);
    }
    activeMachineId = newId || null;
    liveFrame.value = null;
    snapshotError.value = false;
    snapshotTs.value = Date.now();
    editingName.value = false;

    if (newId) {
      attachSocket(newId);
      loadAllLogs();
    }
  },
  { immediate: true }
);

watch(gitType, loadGitLogs);
watch(connEventFilter, loadConnectionLogs);

onBeforeUnmount(() => {
  if (activeMachineId) {
    detachSocket(activeMachineId);
  }
});
</script>

<template>
  <Teleport to="body">
    <div v-if="machine" class="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
      <div class="absolute inset-0 bg-slate-950/80 backdrop-blur-sm" @click="emit('close')" />

      <div
        class="relative z-10 flex h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl"
      >
        <!-- Header -->
        <header class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/80 px-5 py-3.5">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <template v-if="!editingName">
                <h2 class="truncate text-lg font-bold text-slate-100">
                  {{ getMachineDisplayName(machine) }}
                </h2>
                <button
                  type="button"
                  class="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-sky-300"
                  title="แก้ไขชื่อเครื่อง"
                  @click="startEditName"
                >
                  <Edit3 class="h-3.5 w-3.5" />
                </button>
              </template>
              <template v-else>
                <input
                  v-model="draftName"
                  type="text"
                  class="rounded-lg border border-sky-500 bg-slate-900 px-2.5 py-1 text-sm text-slate-100 focus:outline-none"
                  placeholder="ชื่อเครื่อง..."
                  @keydown.enter="saveEditName"
                />
                <button
                  type="button"
                  class="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-sky-500"
                  @click="saveEditName"
                >
                  <Save class="h-3 w-3" />
                  บันทึก
                </button>
              </template>

              <span
                class="rounded-full px-2 py-0.5 text-[11px] font-bold uppercase"
                :class="
                  machine.status === 'DISCONNECTED' || machine.needs_ack || machine.network_alert
                    ? 'bg-rose-600 text-white'
                    : machine.status === 'DROPPED'
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                "
              >
                {{ machine.status }}
              </span>
            </div>
            <div class="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-xs text-slate-400">
              <span>Host: {{ machine.hostname }}</span>
              <span class="text-sky-400">IP: {{ machine.ip_address || '-' }}</span>
              <span>MAC: {{ machine.mac_address }}</span>
            </div>
          </div>

          <div class="flex items-center gap-2">
            <button
              v-if="machine.needs_ack || machine.network_alert"
              type="button"
              class="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-500"
              @click="emit('acknowledge', machine.id)"
            >
              <Check class="h-3.5 w-3.5" />
              Acknowledge Alert
            </button>
            <button
              type="button"
              class="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
              title="รีเฟรชข้อมูล"
              @click="loadAllLogs"
            >
              <RefreshCw class="h-4 w-4" :class="{ 'animate-spin': loadingLogs }" />
            </button>
            <button
              type="button"
              class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              @click="emit('close')"
            >
              <X class="h-5 w-5" />
            </button>
          </div>
        </header>

        <!-- Tab Navigation -->
        <nav class="flex overflow-x-auto border-b border-slate-800 bg-slate-950/40 px-4">
          <button
            v-for="t in tabs"
            :key="t.key"
            type="button"
            class="inline-flex shrink-0 items-center gap-2 border-b-2 px-4 py-3 text-xs font-semibold transition"
            :class="
              activeTab === t.key
                ? 'border-sky-500 text-sky-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            "
            @click="activeTab = t.key"
          >
            <component :is="t.icon" class="h-4 w-4" />
            {{ t.label }}
          </button>
        </nav>

        <!-- Tab Body -->
        <div class="flex-1 overflow-y-auto p-5">
          <!-- TAB 1: LIVE SCREEN & WINDOWS -->
          <div v-if="activeTab === 'screen'" class="grid gap-5 lg:grid-cols-3">
            <div class="lg:col-span-2">
              <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div class="text-xs text-slate-400">
                  Active Window:
                  <span class="font-medium text-slate-200">
                    {{ liveFrame?.activeWindow || machine.active_window || '-' }}
                  </span>
                </div>
                <div class="flex items-center gap-2">
                  <button
                    type="button"
                    class="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition"
                    :class="
                      liveViewActive
                        ? 'bg-rose-600 text-white hover:bg-rose-500'
                        : 'bg-sky-600 text-white hover:bg-sky-500'
                    "
                    @click="toggleLiveView"
                  >
                    <Square v-if="liveViewActive" class="h-3.5 w-3.5" />
                    <Play v-else class="h-3.5 w-3.5" />
                    {{ liveViewActive ? 'หยุด Live View' : 'เปิด Live View (1–2 FPS)' }}
                  </button>
                  <button
                    type="button"
                    class="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                    @click="snapshotTs = Date.now(); snapshotError = false"
                  >
                    รีเฟรชภาพ
                  </button>
                </div>
              </div>

              <div class="relative aspect-video overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
                <img
                  v-if="!snapshotError || liveFrame?.base64"
                  :src="currentScreenSrc"
                  alt="Remote screen"
                  class="h-full w-full object-contain"
                  @error="!liveFrame?.base64 && (snapshotError = true)"
                />
                <div
                  v-else
                  class="flex h-full w-full flex-col items-center justify-center text-slate-500"
                >
                  <Monitor class="h-10 w-10" />
                  <p class="mt-2 text-sm">ยังไม่มีภาพหน้าจอจากเครื่องนี้</p>
                  <p class="text-xs text-slate-600">ลองกด "เปิด Live View" เมื่อ ContestAgent เชื่อมต่อแล้ว</p>
                </div>

                <span
                  v-if="liveViewActive"
                  class="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-2.5 py-0.5 text-[10px] font-bold text-white shadow"
                >
                  <span class="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                  LIVE 1–2 FPS
                </span>
              </div>

              <div class="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                <span>
                  อัปเดตล่าสุด:
                  {{ liveFrame?.updatedAt ? formatDateTime(liveFrame.updatedAt) : '-' }}
                </span>
                <span v-if="liveFrame?.width && liveFrame?.height" class="font-mono">
                  {{ liveFrame.width }} × {{ liveFrame.height }}
                </span>
              </div>
            </div>

            <!-- Window History -->
            <div class="flex flex-col rounded-xl border border-slate-800 bg-slate-950/60">
              <div class="border-b border-slate-800 px-3.5 py-2.5 text-xs font-semibold text-slate-300">
                ประวัติหน้าต่างที่เปิดใช้งาน (Window Log)
              </div>
              <div class="max-h-[420px] flex-1 divide-y divide-slate-800/70 overflow-y-auto">
                <div v-if="windowLogs.length === 0" class="p-6 text-center text-xs text-slate-500">
                  ยังไม่มีประวัติ Window
                </div>
                <div v-for="w in windowLogs" :key="w.id" class="px-3.5 py-2.5 text-xs">
                  <div class="font-medium text-slate-200">{{ w.window_title }}</div>
                  <div class="mt-0.5 flex items-center justify-between font-mono text-[10px] text-slate-500">
                    <span>{{ w.process_name || '-' }}</span>
                    <span>{{ formatTime(w.timestamp) }}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- TAB 2: TRAFFIC INSPECTOR -->
          <div v-else-if="activeTab === 'traffic'" class="space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="flex flex-wrap items-center gap-1.5">
                <button
                  v-for="p in sizePresets"
                  :key="p.bytes"
                  type="button"
                  class="rounded-lg px-2.5 py-1.5 text-xs font-medium transition"
                  :class="
                    trafficMinBytes === p.bytes && trafficCustomKb === ''
                      ? 'bg-sky-600 text-white'
                      : 'border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
                  "
                  @click="selectSizePreset(p.bytes)"
                >
                  {{ p.label }}
                </button>
                <div class="ml-1 flex items-center gap-1">
                  <input
                    v-model="trafficCustomKb"
                    type="number"
                    min="0"
                    placeholder="KB เอง"
                    class="w-20 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                    @keydown.enter="loadTrafficLogs"
                  />
                  <button
                    type="button"
                    class="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                    @click="loadTrafficLogs"
                  >
                    กรอง
                  </button>
                </div>
              </div>

              <div class="flex items-center gap-2">
                <div class="relative">
                  <Search class="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    v-model="trafficSearch"
                    type="text"
                    placeholder="process, domain, IP..."
                    class="w-52 rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-2.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                    @keydown.enter="loadTrafficLogs"
                  />
                </div>
                <button
                  type="button"
                  class="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                  @click="loadTrafficLogs"
                >
                  ค้นหา
                </button>
              </div>
            </div>

            <div class="overflow-x-auto rounded-xl border border-slate-800">
              <table class="min-w-full divide-y divide-slate-800 text-xs">
                <thead class="bg-slate-950/90 text-[11px] uppercase tracking-wider text-slate-400">
                  <tr>
                    <th class="px-3 py-2.5 text-left">เวลา</th>
                    <th class="px-3 py-2.5 text-left">Process</th>
                    <th class="px-3 py-2.5 text-left">Domain (DNS Resolved)</th>
                    <th class="px-3 py-2.5 text-left">Remote IP:Port</th>
                    <th class="px-3 py-2.5 text-right">Download</th>
                    <th class="px-3 py-2.5 text-right">Upload</th>
                    <th class="px-3 py-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-800/70 bg-slate-900/40">
                  <tr v-if="trafficLogs.length === 0">
                    <td colspan="7" class="py-10 text-center text-slate-500">
                      ไม่พบข้อมูล Traffic ตามเงื่อนไขที่เลือก
                    </td>
                  </tr>
                  <tr
                    v-for="row in trafficLogs"
                    :key="row.id"
                    class="hover:bg-slate-800/40"
                    :class="
                      row.bytes_download + row.bytes_upload >= 512000
                        ? 'bg-amber-950/20'
                        : ''
                    "
                  >
                    <td class="whitespace-nowrap px-3 py-2 font-mono text-slate-400">
                      {{ formatTime(row.timestamp) }}
                    </td>
                    <td class="px-3 py-2 font-mono font-medium text-slate-200">
                      {{ row.process_name }}
                    </td>
                    <td class="px-3 py-2">
                      <span
                        v-if="row.domain"
                        class="inline-flex rounded-md bg-sky-500/15 px-2 py-0.5 font-mono text-sky-300 ring-1 ring-sky-500/25"
                      >
                        {{ row.domain }}
                      </span>
                      <span v-else class="text-slate-600">-</span>
                    </td>
                    <td class="whitespace-nowrap px-3 py-2 font-mono text-slate-300">
                      {{ row.remote_ip }}<span v-if="row.remote_port" class="text-slate-500">:{{ row.remote_port }}</span>
                    </td>
                    <td class="whitespace-nowrap px-3 py-2 text-right font-mono text-emerald-300">
                      <span class="inline-flex items-center gap-0.5">
                        <ArrowDown class="h-3 w-3 opacity-60" />
                        {{ formatBytes(row.bytes_download) }}
                      </span>
                    </td>
                    <td class="whitespace-nowrap px-3 py-2 text-right font-mono text-amber-300">
                      <span class="inline-flex items-center gap-0.5">
                        <ArrowUp class="h-3 w-3 opacity-60" />
                        {{ formatBytes(row.bytes_upload) }}
                      </span>
                    </td>
                    <td
                      class="whitespace-nowrap px-3 py-2 text-right font-mono font-bold"
                      :class="
                        row.bytes_download + row.bytes_upload >= 512000
                          ? 'text-rose-400'
                          : 'text-slate-200'
                      "
                    >
                      {{ formatBytes(row.bytes_download + row.bytes_upload) }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <!-- TAB 3: GIT ACTIVITY LOG -->
          <div v-else-if="activeTab === 'git'" class="space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950 p-1">
                <button
                  type="button"
                  class="rounded-lg px-3 py-1.5 text-xs font-semibold transition"
                  :class="gitType === 'all' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'"
                  @click="gitType = 'all'"
                >
                  ทั้งหมด
                </button>
                <button
                  type="button"
                  class="rounded-lg px-3 py-1.5 text-xs font-semibold transition"
                  :class="gitType === 'remote' ? 'bg-rose-600 text-white' : 'text-rose-300 hover:bg-rose-950/60'"
                  @click="gitType = 'remote'"
                >
                  Remote Only
                </button>
                <button
                  type="button"
                  class="rounded-lg px-3 py-1.5 text-xs font-semibold transition"
                  :class="gitType === 'local' ? 'bg-sky-600 text-white' : 'text-sky-300 hover:bg-sky-950/60'"
                  @click="gitType = 'local'"
                >
                  Local Only
                </button>
              </div>
              <span class="text-xs text-slate-400">{{ gitLogs.length }} รายการ</span>
            </div>

            <div v-if="gitLogs.length === 0" class="rounded-xl border border-dashed border-slate-700 py-12 text-center text-sm text-slate-500">
              ยังไม่มีการรันคำสั่ง Git ที่ตรวจพบ
            </div>

            <div v-else class="space-y-2.5">
              <div
                v-for="g in gitLogs"
                :key="g.id"
                class="rounded-xl border p-3.5"
                :class="
                  g.is_remote
                    ? 'border-rose-500/40 bg-rose-950/25'
                    : 'border-sky-500/30 bg-sky-950/20'
                "
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <span
                      class="rounded-md px-2 py-0.5 text-[10px] font-bold uppercase"
                      :class="
                        g.is_remote
                          ? 'bg-rose-600 text-white'
                          : 'bg-sky-600 text-white'
                      "
                    >
                      {{ g.is_remote ? 'REMOTE' : 'LOCAL' }}
                    </span>
                    <span class="font-mono text-xs font-bold text-slate-100">
                      {{ g.command || 'git' }}
                    </span>
                  </div>
                  <span class="font-mono text-[11px] text-slate-400">
                    {{ formatDateTime(g.timestamp) }}
                  </span>
                </div>

                <pre
                  class="mt-2 overflow-x-auto rounded-lg bg-slate-950/90 px-3 py-2 font-mono text-xs text-slate-200 ring-1 ring-slate-800"
                >{{ g.full_cli || g.command }}</pre>

                <div v-if="g.repo_url" class="mt-1.5 flex items-center gap-1.5 text-xs">
                  <span class="text-slate-500">Repo URL:</span>
                  <span class="break-all font-mono text-rose-300">{{ g.repo_url }}</span>
                </div>
              </div>
            </div>
          </div>

          <!-- TAB 4: DNS / URLs -->
          <div v-else-if="activeTab === 'dns'" class="space-y-4">
            <div class="flex items-center gap-2">
              <div class="relative flex-1 max-w-sm">
                <Search class="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  v-model="dnsSearch"
                  type="text"
                  placeholder="ค้นหา domain หรือ IP..."
                  class="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-2.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  @keydown.enter="loadDnsLogs"
                />
              </div>
              <button
                type="button"
                class="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                @click="loadDnsLogs"
              >
                ค้นหา
              </button>
            </div>

            <div class="overflow-x-auto rounded-xl border border-slate-800">
              <table class="min-w-full divide-y divide-slate-800 text-xs">
                <thead class="bg-slate-950/90 text-[11px] uppercase tracking-wider text-slate-400">
                  <tr>
                    <th class="px-3 py-2.5 text-left">เวลา</th>
                    <th class="px-3 py-2.5 text-left">Domain</th>
                    <th class="px-3 py-2.5 text-left">Type</th>
                    <th class="px-3 py-2.5 text-left">Resolved IPs</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-800/70 bg-slate-900/40">
                  <tr v-if="dnsLogs.length === 0">
                    <td colspan="4" class="py-10 text-center text-slate-500">
                      ยังไม่มี DNS Query สำหรับเครื่องนี้
                    </td>
                  </tr>
                  <tr v-for="d in dnsLogs" :key="d.id" class="hover:bg-slate-800/40">
                    <td class="whitespace-nowrap px-3 py-2 font-mono text-slate-400">
                      {{ formatTime(d.timestamp) }}
                    </td>
                    <td class="px-3 py-2 font-mono font-medium text-sky-300">{{ d.domain }}</td>
                    <td class="px-3 py-2 font-mono text-slate-400">{{ d.query_type }}</td>
                    <td class="px-3 py-2 font-mono text-slate-300">{{ d.resolved_ips || '-' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <!-- TAB 5: CONNECTION & ALERTS -->
          <div v-else-if="activeTab === 'connections'" class="space-y-4">
            <div class="flex flex-wrap items-center gap-1.5">
              <button
                v-for="ev in ['', 'CONNECT', 'DROP', 'DISCONNECT', 'NETWORK_CHANGE']"
                :key="ev"
                type="button"
                class="rounded-lg px-2.5 py-1.5 text-xs font-semibold transition"
                :class="
                  connEventFilter === ev
                    ? 'bg-sky-600 text-white'
                    : 'border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
                "
                @click="connEventFilter = ev"
              >
                {{ ev || 'ทั้งหมด' }}
              </button>
            </div>

            <div v-if="connectionLogs.length === 0" class="rounded-xl border border-dashed border-slate-700 py-12 text-center text-sm text-slate-500">
              ไม่มีประวัติเหตุการณ์การเชื่อมต่อ
            </div>

            <div v-else class="divide-y divide-slate-800 overflow-hidden rounded-xl border border-slate-800 bg-slate-950/50">
              <div
                v-for="c in connectionLogs"
                :key="c.id"
                class="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
              >
                <div class="flex items-center gap-2.5">
                  <span
                    class="rounded-md px-2 py-0.5 font-mono text-[10px] font-bold ring-1"
                    :class="connBadgeClass(c.event_type)"
                  >
                    {{ c.event_type }}
                  </span>
                  <span class="text-slate-200">{{ c.detail || '-' }}</span>
                </div>
                <span class="font-mono text-[11px] text-slate-500">
                  {{ formatDateTime(c.timestamp) }}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
