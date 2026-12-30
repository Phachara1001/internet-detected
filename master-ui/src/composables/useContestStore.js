import { reactive, ref, computed } from 'vue';
import { io } from 'socket.io-client';
import { api } from '../services/api';
import { getMachineDisplayName } from '../utils/formatters';
import { playCriticalAlarm, playWarningBeep, setupAudioUnlock } from '../utils/soundAlert';

let initialized = false;
let socketInstance = null;
let tickInterval = null;
let toastSeq = 1;

const state = reactive({
  loaded: false,
  socketConnected: false,
  setup: {
    setupCompleted: false,
    rosterLocked: false,
    contestName: 'LAN Coding Contest',
    selectedNetwork: null,
    dnsPort: 53,
    upstreamDns: '8.8.8.8',
  },
  dnsStatus: {
    running: false,
    bindIp: '',
    port: 53,
    upstreamDns: '8.8.8.8',
    error: null,
    cacheSize: 0,
    queryCount: 0,
  },
  machines: [], // REGISTERED only
  unregistered: [], // UNREGISTERED (non-ignored)
  blocked: [], // BLOCKED
  thumbTimestamps: {}, // machineId -> timestamp
  toasts: [],
  globalDnsLogs: [],
  soundMuted: false,
  nowTick: Date.now(),
});

const socketRef = ref(null);

function sortMachines(list) {
  return [...list].sort((a, b) => {
    const na = getMachineDisplayName(a).toLowerCase();
    const nb = getMachineDisplayName(b).toLowerCase();
    if (na < nb) return -1;
    if (na > nb) return 1;
    return (a.id || 0) - (b.id || 0);
  });
}

function upsertIntoRoleList(machine) {
  if (!machine || !machine.id) return;

  // Remove from all lists first so role transitions never duplicate
  state.machines = state.machines.filter((m) => m.id !== machine.id);
  state.unregistered = state.unregistered.filter((m) => m.id !== machine.id);
  state.blocked = state.blocked.filter((m) => m.id !== machine.id);

  if (machine.role === 'REGISTERED') {
    state.machines = sortMachines([...state.machines, machine]);
  } else if (machine.role === 'UNREGISTERED') {
    if (!machine.ignored) {
      state.unregistered = sortMachines([...state.unregistered, machine]);
    }
  } else if (machine.role === 'BLOCKED') {
    state.blocked = sortMachines([...state.blocked, machine]);
  }
}

function addToast({
  level = 'info',
  title,
  message = '',
  durationMs = 5000,
  machineId = null,
  showAck = false,
  showInspect = false,
}) {
  const id = toastSeq++;
  const toast = {
    id,
    level, // 'critical' | 'warning' | 'success' | 'info'
    title,
    message,
    machineId,
    showAck,
    showInspect,
    createdAt: Date.now(),
  };

  state.toasts.unshift(toast);
  if (state.toasts.length > 6) {
    state.toasts.pop();
  }

  if (durationMs > 0) {
    setTimeout(() => {
      dismissToast(id);
    }, durationMs);
  }

  return id;
}

function dismissToast(id) {
  const idx = state.toasts.findIndex((t) => t.id === id);
  if (idx >= 0) state.toasts.splice(idx, 1);
}

function initSocket() {
  if (socketInstance) return;

  socketInstance = io(window.location.origin, {
    transports: ['websocket', 'polling'],
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
  });
  socketRef.value = socketInstance;

  socketInstance.on('connect', () => {
    state.socketConnected = true;
  });

  socketInstance.on('disconnect', () => {
    state.socketConnected = false;
  });

  socketInstance.on('state:init', (payload) => {
    if (!payload) return;
    if (payload.setup) state.setup = payload.setup;
    if (payload.dnsStatus) state.dnsStatus = payload.dnsStatus;
    state.machines = sortMachines(payload.machines || []);
    state.unregistered = sortMachines(payload.unregistered || []);
    state.blocked = sortMachines(payload.blocked || []);
    state.loaded = true;
  });

  socketInstance.on('setup:updated', (payload) => {
    if (payload?.setup) state.setup = payload.setup;
    if (payload?.dnsStatus) state.dnsStatus = payload.dnsStatus;
  });

  socketInstance.on('setup:locked', (payload) => {
    if (payload?.setup) state.setup = payload.setup;
    if (payload?.dnsStatus) state.dnsStatus = payload.dnsStatus;
    addToast({
      level: 'success',
      title: 'ล็อกรายชื่อเครื่องแข่งเรียบร้อยแล้ว',
      message: 'เริ่มการแข่งขันและเปิดระบบแจ้งเตือนอัตโนมัติ',
      durationMs: 4500,
    });
  });

  socketInstance.on('machine:update', (machine) => {
    upsertIntoRoleList(machine);
  });

  socketInstance.on('machines:lists', (payload) => {
    if (!payload) return;
    if (Array.isArray(payload.machines)) state.machines = sortMachines(payload.machines);
    if (Array.isArray(payload.unregistered)) state.unregistered = sortMachines(payload.unregistered);
    if (Array.isArray(payload.blocked)) state.blocked = sortMachines(payload.blocked);
  });

  socketInstance.on('unregistered:update', (machine) => {
    const existed = state.unregistered.some((m) => m.id === machine?.id);
    upsertIntoRoleList(machine);
    if (machine && !existed && !machine.ignored && state.setup.rosterLocked) {
      if (!state.soundMuted) playWarningBeep();
      addToast({
        level: 'warning',
        title: 'พบเครื่องนอกระบบเชื่อมต่อเข้ามา',
        message: `${getMachineDisplayName(machine)} (${machine.ip_address || machine.mac_address})`,
        durationMs: 7000,
      });
    }
  });

  socketInstance.on('machine:dropped', (payload) => {
    const m = payload?.machine;
    if (!m) return;
    upsertIntoRoleList(m);
    if (m.role === 'REGISTERED') {
      addToast({
        level: 'warning',
        title: `ขาดการติดต่อชั่วคราว (DROPPED)`,
        message: `${getMachineDisplayName(m)} — ไม่ได้รับ Heartbeat`,
        machineId: m.id,
        showInspect: true,
        durationMs: 6500,
      });
    }
  });

  socketInstance.on('alert:critical', (alert) => {
    if (!alert) return;
    if (!state.soundMuted) {
      playCriticalAlarm();
    }
    const label =
      alert.eventType === 'NETWORK_CHANGE'
        ? 'ตรวจพบการเปลี่ยนเครือข่าย (CRITICAL)'
        : 'ขาดการติดต่อ (DISCONNECTED)';

    addToast({
      level: 'critical',
      title: `${label}: ${alert.machineName || 'Unknown'}`,
      message: alert.detail || alert.ip || '',
      machineId: alert.machineId || null,
      showAck: Boolean(alert.machineId),
      showInspect: Boolean(alert.machineId),
      durationMs: 0, // stays until dismissed or acknowledged
    });
  });

  socketInstance.on('screenshot:thumb', (payload) => {
    if (!payload?.machineId) return;
    state.thumbTimestamps[payload.machineId] = payload.updatedAt || Date.now();
  });

  socketInstance.on('dns:query', (log) => {
    if (!log) return;
    state.globalDnsLogs.unshift(log);
    if (state.globalDnsLogs.length > 150) {
      state.globalDnsLogs.pop();
    }
    state.dnsStatus.queryCount = (state.dnsStatus.queryCount || 0) + 1;
  });
}

async function refreshAll() {
  const [setupRes, regRes, unregRes, blockedRes] = await Promise.all([
    api.getSetupStatus(),
    api.getMachines('REGISTERED'),
    api.getMachines('UNREGISTERED', false),
    api.getMachines('BLOCKED'),
  ]);
  state.setup = setupRes.setup;
  state.dnsStatus = setupRes.dnsStatus;
  state.machines = sortMachines(regRes.machines || []);
  state.unregistered = sortMachines(unregRes.machines || []);
  state.blocked = sortMachines(blockedRes.machines || []);
  state.loaded = true;
}

async function loadGlobalDnsLogs(search = '') {
  const [status, res] = await Promise.all([
    api.getDnsStatus(),
    api.getGlobalDnsLogs({ limit: 150, search }),
  ]);
  state.dnsStatus = status;
  state.globalDnsLogs = res.logs || [];
}

function toggleSound() {
  state.soundMuted = !state.soundMuted;
  addToast({
    level: 'info',
    title: state.soundMuted ? 'ปิดเสียงแจ้งเตือนแล้ว' : 'เปิดเสียงแจ้งเตือนแล้ว',
    durationMs: 2200,
  });
}

function testAlarm() {
  playCriticalAlarm();
}

async function acknowledge(machineId) {
  const res = await api.acknowledgeMachine(machineId);
  upsertIntoRoleList(res.machine);
  // Dismiss matching critical toasts for this machine
  state.toasts = state.toasts.filter(
    (t) => !(t.level === 'critical' && t.machineId === Number(machineId))
  );
  return res.machine;
}

async function approve(machineId, customName) {
  const res = await api.approveMachine(machineId, customName);
  upsertIntoRoleList(res.machine);
  addToast({
    level: 'success',
    title: 'อนุมัติเครื่องเข้าแข่งขันแล้ว',
    message: getMachineDisplayName(res.machine),
    durationMs: 4000,
  });
  return res.machine;
}

async function ignore(machineId) {
  const res = await api.ignoreMachine(machineId);
  upsertIntoRoleList(res.machine);
  return res.machine;
}

async function block(machineId) {
  const res = await api.blockMachine(machineId);
  upsertIntoRoleList(res.machine);
  addToast({
    level: 'warning',
    title: 'บล็อกเครื่องเรียบร้อยแล้ว',
    message: getMachineDisplayName(res.machine),
    durationMs: 4000,
  });
  return res.machine;
}

async function rename(machineId, customName) {
  const res = await api.renameMachine(machineId, customName);
  upsertIntoRoleList(res.machine);
  return res.machine;
}

async function remove(machineId) {
  await api.deleteMachine(machineId);
  state.machines = state.machines.filter((m) => m.id !== machineId);
  state.unregistered = state.unregistered.filter((m) => m.id !== machineId);
  state.blocked = state.blocked.filter((m) => m.id !== machineId);
}

export function useContestStore() {
  if (!initialized) {
    initialized = true;
    setupAudioUnlock();
    initSocket();
    refreshAll().catch(() => {});
    tickInterval = setInterval(() => {
      state.nowTick = Date.now();
    }, 1000);
  }

  const stats = computed(() => {
    let online = 0;
    let dropped = 0;
    let critical = 0;
    for (const m of state.machines) {
      if (m.status === 'DISCONNECTED' || m.needs_ack || m.network_alert) {
        critical++;
      } else if (m.status === 'DROPPED') {
        dropped++;
      } else {
        online++;
      }
    }
    return {
      total: state.machines.length,
      online,
      dropped,
      critical,
      unregistered: state.unregistered.length,
      blocked: state.blocked.length,
    };
  });

  return {
    state,
    socket: socketRef,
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
  };
}
