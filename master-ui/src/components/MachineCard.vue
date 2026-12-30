<script setup>
import { ref, computed, watch } from 'vue';
import {
  Monitor,
  Check,
  AlertOctagon,
  WifiOff,
  Clock,
  ShieldAlert,
} from 'lucide-vue-next';
import { formatDuration, formatTime, getMachineDisplayName } from '../utils/formatters';

const props = defineProps({
  machine: { type: Object, required: true },
  thumbTs: { type: Number, default: 0 },
  nowTick: { type: Number, required: true },
});

const emit = defineEmits(['open', 'acknowledge']);

const imageFailed = ref(false);

watch(
  () => props.thumbTs,
  () => {
    imageFailed.value = false;
  }
);

const isCritical = computed(
  () =>
    props.machine.status === 'DISCONNECTED' ||
    Boolean(props.machine.needs_ack) ||
    Boolean(props.machine.network_alert)
);

const isDropped = computed(() => !isCritical.value && props.machine.status === 'DROPPED');

const elapsedMissingMs = computed(() => {
  const since = props.machine.dropped_since || props.machine.last_seen;
  if (!since) return 0;
  return Math.max(0, props.nowTick - Number(since));
});

const screenshotUrl = computed(() => {
  const t = props.thumbTs || props.machine.last_seen || 0;
  return `/api/machines/${props.machine.id}/screenshot?t=${t}`;
});

const alertText = computed(() => {
  if (props.machine.network_alert && props.machine.network_alert_detail) {
    return props.machine.network_alert_detail;
  }
  if (props.machine.disconnect_reason) {
    return props.machine.disconnect_reason;
  }
  if (props.machine.status === 'DISCONNECTED') {
    return 'ขาดการติดต่อเกิน 15 วินาที';
  }
  return '';
});
</script>

<template>
  <article
    class="group relative flex cursor-pointer flex-col overflow-hidden rounded-2xl border bg-slate-900/90 transition hover:bg-slate-900"
    :class="[
      isCritical
        ? 'critical-card-blink border-rose-500'
        : isDropped
          ? 'border-amber-500/70 shadow-lg shadow-amber-950/30'
          : 'border-slate-800 hover:border-sky-500/50',
    ]"
    @click="emit('open', machine)"
  >
    <!-- Screenshot Preview (16:9) -->
    <div class="relative aspect-video w-full overflow-hidden bg-slate-950">
      <img
        v-if="!imageFailed"
        :src="screenshotUrl"
        :alt="getMachineDisplayName(machine)"
        class="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
        loading="lazy"
        @error="imageFailed = true"
      />
      <div
        v-else
        class="flex h-full w-full flex-col items-center justify-center gap-1.5 text-slate-600"
      >
        <Monitor class="h-8 w-8" />
        <span class="text-[11px]">รอภาพหน้าจอ...</span>
      </div>

      <!-- Status Badge (Top-Left) -->
      <div class="absolute left-2.5 top-2.5 flex items-center gap-1.5">
        <span
          v-if="isCritical"
          class="inline-flex items-center gap-1 rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white shadow"
        >
          <ShieldAlert v-if="machine.network_alert" class="h-3 w-3" />
          <WifiOff v-else class="h-3 w-3" />
          {{ machine.network_alert ? 'NETWORK ALERT' : 'DISCONNECTED' }}
        </span>
        <span
          v-else-if="isDropped"
          class="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-950 shadow"
        >
          <Clock class="h-3 w-3" />
          DROPPED {{ formatDuration(elapsedMissingMs) }}
        </span>
        <span
          v-else
          class="inline-flex items-center gap-1 rounded-full bg-slate-950/80 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 ring-1 ring-emerald-500/40 backdrop-blur-sm"
        >
          <span class="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          ONLINE
        </span>
      </div>

      <!-- Last Seen (Top-Right) -->
      <span
        class="absolute right-2.5 top-2.5 rounded-md bg-slate-950/75 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 backdrop-blur-sm"
      >
        {{ formatTime(machine.last_seen) }}
      </span>

      <!-- Critical Overlay Banner -->
      <div
        v-if="isCritical"
        class="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-rose-950/90 px-3 py-2 text-xs text-rose-100 backdrop-blur-sm"
      >
        <div class="flex min-w-0 items-center gap-1.5">
          <AlertOctagon class="h-4 w-4 shrink-0 text-rose-400" />
          <span class="truncate font-medium">
            {{ alertText }}
            <span v-if="machine.status === 'DISCONNECTED'" class="ml-1 font-mono text-rose-300">
              ({{ formatDuration(elapsedMissingMs) }})
            </span>
          </span>
        </div>
        <button
          v-if="machine.needs_ack || machine.network_alert"
          type="button"
          class="inline-flex shrink-0 items-center gap-1 rounded-md bg-rose-500 px-2 py-1 text-[11px] font-bold text-white shadow hover:bg-rose-400"
          @click.stop="emit('acknowledge', machine.id)"
        >
          <Check class="h-3 w-3" />
          Ack
        </button>
      </div>
    </div>

    <!-- Card Body -->
    <div class="flex flex-1 flex-col justify-between gap-2 p-3">
      <div class="min-w-0">
        <div class="flex items-center justify-between gap-2">
          <h3 class="truncate text-sm font-bold text-slate-100">
            {{ getMachineDisplayName(machine) }}
          </h3>
          <span class="shrink-0 font-mono text-[11px] text-sky-400">
            {{ machine.ip_address || '-' }}
          </span>
        </div>
        <p class="truncate font-mono text-[10px] text-slate-500">
          {{ machine.hostname }} · {{ machine.mac_address }}
        </p>
      </div>

      <!-- Active Window -->
      <div
        class="flex items-center gap-1.5 rounded-lg bg-slate-950/70 px-2 py-1.5 text-[11px] text-slate-300 ring-1 ring-slate-800/80"
        :title="machine.active_window || 'ไม่มีข้อมูลหน้าต่าง'"
      >
        <Monitor class="h-3.5 w-3.5 shrink-0 text-slate-500" />
        <span class="truncate">
          {{ machine.active_window || 'รอข้อมูล Active Window...' }}
        </span>
      </div>
    </div>
  </article>
</template>
