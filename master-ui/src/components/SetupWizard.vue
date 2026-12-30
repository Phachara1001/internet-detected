<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import {
  Wifi,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Monitor,
  Lock,
  Save,
  Trash2,
  Globe,
  Unlock,
} from 'lucide-vue-next';
import { api } from '../services/api';

const props = defineProps({
  setup: { type: Object, required: true },
  dnsStatus: { type: Object, required: true },
  machines: { type: Array, required: true },
  unregistered: { type: Array, required: true },
});

const emit = defineEmits(['locked', 'toast', 'refresh']);

// Step 1: Network selection
const interfaces = ref([]);
const loadingIfaces = ref(false);
const savingNetwork = ref(false);
const selectedIp = ref(props.setup.selectedNetwork?.ip || '');
const contestName = ref(props.setup.contestName || 'LAN Coding Contest');
const dnsPort = ref(props.setup.dnsPort || 53);
const upstreamDns = ref(props.setup.upstreamDns || '8.8.8.8');

// Step 2: Staging machines
const customNames = ref({});
const selectedIds = ref({});
const savingRowId = ref(null);
const locking = ref(false);

const stagingMachines = computed(() => {
  const combined = [...props.machines, ...props.unregistered];
  return combined.sort((a, b) => (a.id || 0) - (b.id || 0));
});

watch(
  stagingMachines,
  (list) => {
    for (const m of list) {
      if (customNames.value[m.id] === undefined) {
        customNames.value[m.id] = m.custom_name || '';
      }
      if (selectedIds.value[m.id] === undefined) {
        selectedIds.value[m.id] = true;
      }
    }
  },
  { immediate: true }
);

watch(
  () => props.setup,
  (s) => {
    if (s?.selectedNetwork?.ip && !selectedIp.value) selectedIp.value = s.selectedNetwork.ip;
    if (s?.contestName) contestName.value = s.contestName;
    if (s?.dnsPort) dnsPort.value = s.dnsPort;
    if (s?.upstreamDns) upstreamDns.value = s.upstreamDns;
  },
  { deep: true }
);

const selectedCount = computed(
  () => stagingMachines.value.filter((m) => selectedIds.value[m.id]).length
);

async function fetchInterfaces() {
  loadingIfaces.value = true;
  try {
    const res = await api.getNetworkInterfaces();
    interfaces.value = res.interfaces || [];
    if (!selectedIp.value && interfaces.value.length > 0) {
      selectedIp.value = interfaces.value[0].ip;
    }
  } catch (err) {
    emit('toast', {
      level: 'critical',
      title: 'สแกน Network Interface ไม่สำเร็จ',
      message: err.message,
      durationMs: 5000,
    });
  } finally {
    loadingIfaces.value = false;
  }
}

async function applyNetwork() {
  const iface = interfaces.value.find((i) => i.ip === selectedIp.value);
  if (!iface) {
    emit('toast', {
      level: 'warning',
      title: 'กรุณาเลือก Network Adapter ก่อน',
      durationMs: 3500,
    });
    return;
  }

  savingNetwork.value = true;
  try {
    const res = await api.selectCompetitionNetwork({
      name: iface.name,
      ip: iface.ip,
      netmask: iface.netmask,
      subnet: iface.subnet,
      gateway: iface.gateway,
      mac: iface.mac,
      dnsPort: Number(dnsPort.value) || 53,
      upstreamDns: upstreamDns.value.trim() || '8.8.8.8',
      contestName: contestName.value.trim() || 'LAN Coding Contest',
    });

    if (res.dnsStatus?.running) {
      emit('toast', {
        level: 'success',
        title: 'ผูกวงเครือข่ายและเปิด Local DNS สำเร็จ',
        message: `${res.selectedNetwork.ip} (DNS :${res.dnsStatus.port})`,
        durationMs: 4500,
      });
    } else {
      emit('toast', {
        level: 'warning',
        title: 'บันทึกวงเครือข่ายแล้ว แต่ Local DNS ยังไม่ทำงาน',
        message: res.dnsStatus?.error || 'พอร์ต 53 อาจต้องรันด้วยสิทธิ์ Administrator หรือชนกับบริการอื่น',
        durationMs: 8000,
      });
    }
    emit('refresh');
  } catch (err) {
    emit('toast', {
      level: 'critical',
      title: 'บันทึกวงเครือข่ายไม่สำเร็จ',
      message: err.message,
      durationMs: 5000,
    });
  } finally {
    savingNetwork.value = false;
  }
}

async function saveRowName(machine) {
  savingRowId.value = machine.id;
  try {
    await api.renameMachine(machine.id, customNames.value[machine.id] || '');
    emit('toast', {
      level: 'success',
      title: 'บันทึกชื่อเครื่องแล้ว',
      message: customNames.value[machine.id] || machine.hostname,
      durationMs: 2500,
    });
  } catch (err) {
    emit('toast', { level: 'critical', title: 'แก้ไขชื่อไม่สำเร็จ', message: err.message });
  } finally {
    savingRowId.value = null;
  }
}

async function deleteRow(machine) {
  try {
    await api.deleteMachine(machine.id);
    emit('refresh');
  } catch (err) {
    emit('toast', { level: 'critical', title: 'ลบเครื่องไม่สำเร็จ', message: err.message });
  }
}

async function handleLockRoster() {
  locking.value = true;
  try {
    const ids = stagingMachines.value
      .filter((m) => selectedIds.value[m.id])
      .map((m) => m.id);
    const namesMap = {};
    for (const m of stagingMachines.value) {
      namesMap[m.id] = (customNames.value[m.id] || '').trim();
    }

    await api.lockRoster({
      machineIds: ids.length > 0 ? ids : [],
      customNames: namesMap,
      contestName: contestName.value.trim() || 'LAN Coding Contest',
    });

    emit('refresh');
    emit('locked');
  } catch (err) {
    emit('toast', {
      level: 'critical',
      title: 'ล็อกรายชื่อไม่สำเร็จ',
      message: err.message,
      durationMs: 5000,
    });
  } finally {
    locking.value = false;
  }
}

async function handleUnlockRoster() {
  try {
    await api.unlockRoster();
    emit('refresh');
    emit('toast', {
      level: 'info',
      title: 'ปลดล็อกรายชื่อแล้ว',
      message: 'สามารถเพิ่มหรือปรับแก้รายชื่อเครื่องได้ชั่วคราว',
      durationMs: 3500,
    });
  } catch (err) {
    emit('toast', { level: 'critical', title: 'ปลดล็อกไม่สำเร็จ', message: err.message });
  }
}

onMounted(fetchInterfaces);
</script>

<template>
  <div class="mx-auto max-w-6xl space-y-6 px-4 py-6">
    <!-- Intro Header -->
    <div
      class="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5"
    >
      <div>
        <h2 class="text-xl font-bold text-slate-100">ตั้งค่าระบบและลงทะเบียนเครื่องแข่ง</h2>
        <p class="mt-1 text-sm text-slate-400">
          กำหนดวง LAN การแข่งขัน เปิด Local DNS Logger ตั้งชื่อเครื่องที่เชื่อมต่อเข้ามา แล้วกดล็อกรายชื่อเพื่อเริ่มการแข่งขัน
        </p>
      </div>
      <div v-if="setup.rosterLocked" class="flex items-center gap-2">
        <span
          class="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/30"
        >
          <Lock class="h-3.5 w-3.5" />
          Roster ถูกล็อกอยู่
        </span>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/20"
          @click="handleUnlockRoster"
        >
          <Unlock class="h-3.5 w-3.5" />
          ปลดล็อก
        </button>
      </div>
    </div>

    <!-- Step 1: Network Selection -->
    <section class="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
      <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <span
            class="flex h-7 w-7 items-center justify-center rounded-full bg-sky-500/20 text-xs font-bold text-sky-300 ring-1 ring-sky-500/40"
          >
            1
          </span>
          <div>
            <h3 class="font-semibold text-slate-100">เลือกวงเครือข่ายการแข่งขัน (Competition Network)</h3>
            <p class="text-xs text-slate-400">
              WebSocket และ Local DNS จะผูกเข้ากับ Subnet ที่เลือกเพื่อป้องกันการแอบสลับวงเน็ต
            </p>
          </div>
        </div>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
          :disabled="loadingIfaces"
          @click="fetchInterfaces"
        >
          <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': loadingIfaces }" />
          สแกนใหม่
        </button>
      </div>

      <!-- Interfaces Grid -->
      <div v-if="interfaces.length > 0" class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <button
          v-for="iface in interfaces"
          :key="`${iface.name}-${iface.ip}`"
          type="button"
          class="group rounded-xl border p-4 text-left transition"
          :class="
            selectedIp === iface.ip
              ? 'border-sky-500 bg-sky-500/10 ring-1 ring-sky-500/40'
              : 'border-slate-800 bg-slate-950/60 hover:border-slate-600'
          "
          @click="selectedIp = iface.ip"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="flex items-center gap-2">
              <Wifi
                class="h-4 w-4 shrink-0"
                :class="selectedIp === iface.ip ? 'text-sky-400' : 'text-slate-500'"
              />
              <span class="truncate text-sm font-semibold text-slate-100">{{ iface.name }}</span>
            </div>
            <CheckCircle2
              v-if="selectedIp === iface.ip"
              class="h-4 w-4 shrink-0 text-sky-400"
            />
          </div>
          <div class="mt-3 space-y-1 font-mono text-xs text-slate-300">
            <div class="flex justify-between">
              <span class="text-slate-500">IP:</span>
              <span class="text-sky-300">{{ iface.ip }}</span>
            </div>
            <div class="flex justify-between">
              <span class="text-slate-500">Subnet:</span>
              <span>{{ iface.subnet || iface.netmask }}</span>
            </div>
            <div class="flex justify-between">
              <span class="text-slate-500">Gateway:</span>
              <span>{{ iface.gateway || '-' }}</span>
            </div>
            <div class="flex justify-between">
              <span class="text-slate-500">MAC:</span>
              <span class="text-slate-400">{{ iface.mac || '-' }}</span>
            </div>
          </div>
        </button>
      </div>
      <div
        v-else
        class="rounded-xl border border-dashed border-slate-700 py-8 text-center text-sm text-slate-400"
      >
        {{ loadingIfaces ? 'กำลังสแกน Network Adapters...' : 'ไม่พบ IPv4 Network Adapter ภายนอก' }}
      </div>

      <!-- Contest Name & DNS Settings -->
      <div class="mt-5 grid gap-4 border-t border-slate-800/80 pt-5 sm:grid-cols-3">
        <div>
          <label class="mb-1 block text-xs font-medium text-slate-400">ชื่อการแข่งขัน</label>
          <input
            v-model="contestName"
            type="text"
            class="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
            placeholder="LAN Coding Contest"
          />
        </div>
        <div>
          <label class="mb-1 block text-xs font-medium text-slate-400">Local DNS Port</label>
          <input
            v-model.number="dnsPort"
            type="number"
            min="1"
            max="65535"
            class="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
          />
        </div>
        <div>
          <label class="mb-1 block text-xs font-medium text-slate-400">Upstream DNS</label>
          <input
            v-model="upstreamDns"
            type="text"
            class="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
            placeholder="8.8.8.8"
          />
        </div>
      </div>

      <div class="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2 text-xs">
          <Globe
            class="h-4 w-4"
            :class="dnsStatus.running ? 'text-emerald-400' : 'text-amber-400'"
          />
          <span v-if="dnsStatus.running" class="text-emerald-300">
            Local DNS กำลังทำงานบน <span class="font-mono">{{ dnsStatus.bindIp }}:{{ dnsStatus.port }}</span>
            (Upstream: {{ dnsStatus.upstreamDns }})
          </span>
          <span v-else class="text-amber-300">
            Local DNS รอเริ่มทำงาน
            <span v-if="dnsStatus.error" class="text-rose-300">({{ dnsStatus.error }})</span>
          </span>
        </div>
        <button
          type="button"
          class="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-sky-500 disabled:opacity-50"
          :disabled="savingNetwork || !selectedIp"
          @click="applyNetwork"
        >
          <Wifi class="h-4 w-4" />
          {{ savingNetwork ? 'กำลังบันทึก...' : 'ผูกวงเครือข่ายและเริ่ม Local DNS' }}
        </button>
      </div>
    </section>

    <!-- Step 2: Auto-Discovery Staging & Rename -->
    <section class="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
      <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <span
            class="flex h-7 w-7 items-center justify-center rounded-full bg-sky-500/20 text-xs font-bold text-sky-300 ring-1 ring-sky-500/40"
          >
            2
          </span>
          <div>
            <h3 class="font-semibold text-slate-100">
              เครื่องแข่งที่เชื่อมต่อเข้ามา (Auto-Discovery & Staging)
            </h3>
            <p class="text-xs text-slate-400">
              รัน <code class="rounded bg-slate-800 px-1 py-0.5 font-mono text-sky-300">ContestAgent.exe</code> บนเครื่องแข่งแล้วเครื่องจะโผล่ที่นี่แบบ Real-time เพื่อตั้งชื่อ
            </p>
          </div>
        </div>
        <span class="rounded-full bg-slate-800 px-3 py-1 text-xs font-medium text-slate-300">
          พบ {{ stagingMachines.length }} เครื่อง (เลือก {{ selectedCount }})
        </span>
      </div>

      <div v-if="stagingMachines.length === 0" class="rounded-xl border border-dashed border-slate-700 py-10 text-center">
        <Monitor class="mx-auto h-8 w-8 text-slate-600" />
        <p class="mt-2 text-sm text-slate-300">ยังไม่มีเครื่องแข่งเชื่อมต่อเข้ามา</p>
        <p class="mt-1 text-xs text-slate-500">
          คุณสามารถกด "บันทึกและเริ่มการแข่งขัน" เพื่อเข้าหน้า Dashboard ก่อน แล้วค่อย Approve เครื่องทีหลังได้
        </p>
      </div>

      <div v-else class="overflow-x-auto rounded-xl border border-slate-800">
        <table class="min-w-full divide-y divide-slate-800 text-sm">
          <thead class="bg-slate-950/80 text-xs uppercase tracking-wider text-slate-400">
            <tr>
              <th class="px-3 py-2.5 text-center">เลือก</th>
              <th class="px-3 py-2.5 text-left">ชื่อที่ใช้แสดง (Custom Name)</th>
              <th class="px-3 py-2.5 text-left">Hostname / UUID</th>
              <th class="px-3 py-2.5 text-left">IP / MAC</th>
              <th class="px-3 py-2.5 text-left">สถานะ</th>
              <th class="px-3 py-2.5 text-right">จัดการ</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-800/70 bg-slate-900/40">
            <tr v-for="m in stagingMachines" :key="m.id" class="hover:bg-slate-800/40">
              <td class="px-3 py-2.5 text-center">
                <input
                  v-model="selectedIds[m.id]"
                  type="checkbox"
                  class="h-4 w-4 rounded border-slate-600 bg-slate-950 text-sky-500 focus:ring-sky-500"
                />
              </td>
              <td class="px-3 py-2.5">
                <input
                  v-model="customNames[m.id]"
                  type="text"
                  class="w-full min-w-[180px] rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
                  :placeholder="m.hostname || 'เช่น เครื่อง 01 - ทีม A'"
                  @keydown.enter="saveRowName(m)"
                />
              </td>
              <td class="px-3 py-2.5">
                <div class="font-medium text-slate-200">{{ m.hostname }}</div>
                <div class="truncate font-mono text-[11px] text-slate-500" :title="m.machine_uuid">
                  {{ m.machine_uuid }}
                </div>
              </td>
              <td class="px-3 py-2.5 font-mono text-xs">
                <div class="text-sky-300">{{ m.ip_address || '-' }}</div>
                <div class="text-slate-500">{{ m.mac_address }}</div>
              </td>
              <td class="px-3 py-2.5">
                <span
                  class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                  :class="
                    m.role === 'REGISTERED'
                      ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                      : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
                  "
                >
                  {{ m.role }}
                </span>
              </td>
              <td class="px-3 py-2.5 text-right">
                <div class="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 hover:bg-slate-700"
                    :disabled="savingRowId === m.id"
                    title="บันทึกชื่อ"
                    @click="saveRowName(m)"
                  >
                    <Save class="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-xs text-rose-300 hover:bg-rose-500/20"
                    title="ลบเครื่อง"
                    @click="deleteRow(m)"
                  >
                    <Trash2 class="h-3.5 w-3.5" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- Step 3: Save & Lock -->
    <section
      class="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-500/30 bg-emerald-950/20 p-5"
    >
      <div class="flex items-center gap-3">
        <span
          class="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-500/20 text-xs font-bold text-emerald-300 ring-1 ring-emerald-500/40"
        >
          3
        </span>
        <div>
          <h3 class="font-semibold text-slate-100">บันทึกและล็อกรายชื่อ (Save & Lock Roster)</h3>
          <p class="text-xs text-slate-400">
            เครื่องที่เชื่อมต่อเข้ามาหลังจากกดล็อก จะถูกแยกไปที่แถบ
            <span class="text-amber-300">"เครื่องนอกระบบ (Unregistered)"</span> โดยอัตโนมัติ
          </p>
        </div>
      </div>

      <button
        type="button"
        class="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white shadow-lg shadow-emerald-950/50 transition hover:bg-emerald-500 disabled:opacity-50"
        :disabled="locking"
        @click="handleLockRoster"
      >
        <Lock class="h-4 w-4" />
        {{ locking ? 'กำลังล็อกรายชื่อ...' : 'บันทึกและเริ่มการแข่งขัน' }}
      </button>
    </section>

    <!-- Small reminder when DNS isn't running -->
    <div
      v-if="setup.selectedNetwork?.ip && !dnsStatus.running"
      class="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-950/30 p-3.5 text-xs text-amber-200"
    >
      <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
      <span>
        หมายเหตุ: บน Windows พอร์ต DNS <code class="font-mono">53</code> ต้องเปิดโปรแกรมด้วยสิทธิ์
        <strong>Administrator</strong> และต้องไม่ชนกับ DNS service อื่น (สามารถเปลี่ยนเป็นพอร์ตทดสอบเช่น <code class="font-mono">5353</code> ได้ขณะพัฒนา)
      </span>
    </div>
  </div>
</template>
