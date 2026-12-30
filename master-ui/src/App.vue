<script setup>
import { ref, computed, watch } from 'vue';
import { AlertTriangle, ChevronRight } from 'lucide-vue-next';
import { useContestStore } from './composables/useContestStore';
import TopBar from './components/TopBar.vue';
import ToastContainer from './components/ToastContainer.vue';
import SetupWizard from './components/SetupWizard.vue';
import DashboardGrid from './components/DashboardGrid.vue';
import UnregisteredPanel from './components/UnregisteredPanel.vue';
import MachineInspectorModal from './components/MachineInspectorModal.vue';
import GlobalDnsModal from './components/GlobalDnsModal.vue';

const {
  state,
  socket,
  stats,
  refreshAll,
  loadGlobalDnsLogs,
  addToast,
  dismissToast,
  toggleSound,
  testAlarm,
  acknowledge,
  approve,
  ignore,
  block,
  rename,
  remove,
} = useContestStore();

const forceShowSetup = ref(false);
const unregisteredOpen = ref(false);
const dnsModalOpen = ref(false);
const inspectedMachineId = ref(null);

const activeView = computed(() => {
  if (forceShowSetup.value) return 'setup';
  if (state.loaded && !state.setup.rosterLocked) return 'setup';
  return 'dashboard';
});

const inspectedMachine = computed(() => {
  if (!inspectedMachineId.value) return null;
  return (
    state.machines.find((m) => m.id === inspectedMachineId.value) ||
    state.unregistered.find((m) => m.id === inspectedMachineId.value) ||
    state.blocked.find((m) => m.id === inspectedMachineId.value) ||
    null
  );
});

watch(
  () => state.setup.rosterLocked,
  (locked) => {
    if (locked) forceShowSetup.value = false;
  }
);

function toggleSetup() {
  if (activeView.value === 'setup') {
    forceShowSetup.value = false;
  } else {
    forceShowSetup.value = true;
  }
}

function openInspector(machineOrId) {
  const id = typeof machineOrId === 'object' ? machineOrId?.id : machineOrId;
  if (!id) return;
  inspectedMachineId.value = Number(id);
}

async function handleAcknowledge(machineId) {
  try {
    await acknowledge(machineId);
  } catch (err) {
    addToast({ level: 'critical', title: 'Acknowledge ไม่สำเร็จ', message: err.message });
  }
}

async function handleApprove(machineId, customName) {
  try {
    await approve(machineId, customName);
  } catch (err) {
    addToast({ level: 'critical', title: 'Approve ไม่สำเร็จ', message: err.message });
  }
}

async function handleIgnore(machineId) {
  try {
    await ignore(machineId);
  } catch (err) {
    addToast({ level: 'critical', title: 'Ignore ไม่สำเร็จ', message: err.message });
  }
}

async function handleBlock(machineId) {
  try {
    await block(machineId);
  } catch (err) {
    addToast({ level: 'critical', title: 'Block ไม่สำเร็จ', message: err.message });
  }
}

async function handleRename(machineId, customName) {
  try {
    await rename(machineId, customName);
  } catch (err) {
    addToast({ level: 'critical', title: 'เปลี่ยนชื่อไม่สำเร็จ', message: err.message });
  }
}

async function handleDelete(machineId) {
  try {
    await remove(machineId);
  } catch (err) {
    addToast({ level: 'critical', title: 'ลบเครื่องไม่สำเร็จ', message: err.message });
  }
}
</script>

<template>
  <div class="min-h-screen bg-slate-950 text-slate-100">
    <TopBar
      :setup="state.setup"
      :dns-status="state.dnsStatus"
      :stats="stats"
      :socket-connected="state.socketConnected"
      :sound-muted="state.soundMuted"
      :active-view="activeView"
      @open-unregistered="unregisteredOpen = true"
      @open-dns="dnsModalOpen = true"
      @toggle-setup="toggleSetup"
      @toggle-sound="toggleSound"
      @test-alarm="testAlarm"
    />

    <!-- Mid-contest alert strip when unregistered machines arrive -->
    <div
      v-if="activeView === 'dashboard' && state.setup.rosterLocked && state.unregistered.length > 0"
      class="border-b border-amber-500/40 bg-amber-950/50"
    >
      <div class="mx-auto flex max-w-[1920px] items-center justify-between gap-3 px-4 py-2 text-xs text-amber-200">
        <div class="flex items-center gap-2">
          <AlertTriangle class="h-4 w-4 shrink-0 text-amber-400 animate-pulse" />
          <span>
            ตรวจพบเครื่องนอกระบบ (Unregistered) จำนวน
            <strong>{{ state.unregistered.length }}</strong> เครื่อง — ไม่ได้นำมารวมในหน้า Grid หลัก
          </span>
        </div>
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-md bg-amber-500 px-2.5 py-1 font-semibold text-slate-950 hover:bg-amber-400"
          @click="unregisteredOpen = true"
        >
          ตรวจสอบ
          <ChevronRight class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>

    <!-- Main View -->
    <main>
      <SetupWizard
        v-if="activeView === 'setup'"
        :setup="state.setup"
        :dns-status="state.dnsStatus"
        :machines="state.machines"
        :unregistered="state.unregistered"
        @locked="forceShowSetup = false"
        @toast="addToast"
        @refresh="refreshAll"
      />

      <DashboardGrid
        v-else
        :machines="state.machines"
        :thumb-timestamps="state.thumbTimestamps"
        :now-tick="state.nowTick"
        @open-machine="openInspector"
        @acknowledge="handleAcknowledge"
        @open-setup="forceShowSetup = true"
      />
    </main>

    <!-- Drawers & Modals -->
    <UnregisteredPanel
      :open="unregisteredOpen"
      :unregistered="state.unregistered"
      :blocked="state.blocked"
      @close="unregisteredOpen = false"
      @approve="handleApprove"
      @ignore="handleIgnore"
      @block="handleBlock"
      @delete="handleDelete"
    />

    <MachineInspectorModal
      :machine="inspectedMachine"
      :socket="socket"
      @close="inspectedMachineId = null"
      @acknowledge="handleAcknowledge"
      @rename="handleRename"
    />

    <GlobalDnsModal
      :open="dnsModalOpen"
      :dns-status="state.dnsStatus"
      :logs="state.globalDnsLogs"
      @close="dnsModalOpen = false"
      @refresh="loadGlobalDnsLogs"
    />

    <ToastContainer
      :toasts="state.toasts"
      @dismiss="dismissToast"
      @inspect="openInspector"
      @acknowledge="handleAcknowledge"
    />
  </div>
</template>
