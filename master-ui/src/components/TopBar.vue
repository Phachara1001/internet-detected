<script setup>
import {
  ShieldCheck,
  Wifi,
  Globe,
  AlertTriangle,
  Volume2,
  VolumeX,
  BellRing,
  Settings,
  Lock,
  MonitorCheck,
} from 'lucide-vue-next';

const props = defineProps({
  setup: { type: Object, required: true },
  dnsStatus: { type: Object, required: true },
  stats: { type: Object, required: true },
  socketConnected: { type: Boolean, default: false },
  soundMuted: { type: Boolean, default: false },
  activeView: { type: String, default: 'dashboard' },
});

const emit = defineEmits([
  'open-unregistered',
  'open-dns',
  'toggle-setup',
  'toggle-sound',
  'test-alarm',
]);
</script>

<template>
  <header
    class="sticky top-0 z-30 border-b border-slate-800/90 bg-slate-950/90 backdrop-blur-md"
  >
    <div class="mx-auto flex max-w-[1920px] flex-wrap items-center justify-between gap-3 px-4 py-3">
      <!-- Left: Branding & Network Badge -->
      <div class="flex min-w-0 items-center gap-3">
        <div
          class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30"
        >
          <ShieldCheck class="h-5 w-5" />
        </div>
        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <h1 class="truncate text-sm font-bold tracking-wide text-slate-100 sm:text-base">
              {{ setup.contestName || 'LAN Coding Contest Monitor' }}
            </h1>
            <span
              class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
              :class="
                socketConnected
                  ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                  : 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30'
              "
            >
              <span
                class="h-1.5 w-1.5 rounded-full"
                :class="socketConnected ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'"
              />
              {{ socketConnected ? 'LIVE' : 'OFFLINE' }}
            </span>
          </div>
          <div class="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span v-if="setup.selectedNetwork?.ip" class="inline-flex items-center gap-1 font-mono">
              <Wifi class="h-3 w-3 text-sky-400" />
              {{ setup.selectedNetwork.ip }}
              <span v-if="setup.selectedNetwork.subnet" class="text-slate-500">
                ({{ setup.selectedNetwork.subnet }})
              </span>
            </span>
            <span v-else class="text-amber-400">ยังไม่ได้เลือกวงเครือข่าย</span>
            <span
              v-if="setup.rosterLocked"
              class="inline-flex items-center gap-1 rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] font-medium text-slate-300"
            >
              <Lock class="h-2.5 w-2.5 text-emerald-400" />
              Roster Locked
            </span>
          </div>
        </div>
      </div>

      <!-- Center: Live Stats Pills -->
      <div class="flex items-center gap-2 text-xs font-medium">
        <div
          class="flex items-center gap-1.5 rounded-lg bg-slate-900 px-2.5 py-1.5 ring-1 ring-slate-800"
        >
          <MonitorCheck class="h-3.5 w-3.5 text-slate-400" />
          <span class="text-slate-300">ทั้งหมด {{ stats.total }}</span>
        </div>
        <div
          class="flex items-center gap-1.5 rounded-lg bg-emerald-950/50 px-2.5 py-1.5 text-emerald-300 ring-1 ring-emerald-500/25"
        >
          <span class="h-2 w-2 rounded-full bg-emerald-400" />
          <span>Online {{ stats.online }}</span>
        </div>
        <div
          class="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 ring-1"
          :class="
            stats.dropped > 0
              ? 'bg-amber-950/70 text-amber-300 ring-amber-500/40'
              : 'bg-slate-900 text-slate-400 ring-slate-800'
          "
        >
          <span
            class="h-2 w-2 rounded-full"
            :class="stats.dropped > 0 ? 'bg-amber-400 animate-pulse' : 'bg-slate-600'"
          />
          <span>Dropped {{ stats.dropped }}</span>
        </div>
        <div
          class="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 ring-1"
          :class="
            stats.critical > 0
              ? 'bg-rose-950/80 text-rose-200 ring-rose-500/60 animate-pulse'
              : 'bg-slate-900 text-slate-400 ring-slate-800'
          "
        >
          <span
            class="h-2 w-2 rounded-full"
            :class="stats.critical > 0 ? 'bg-rose-500' : 'bg-slate-600'"
          />
          <span>Critical {{ stats.critical }}</span>
        </div>
      </div>

      <!-- Right: Action Buttons -->
      <div class="flex items-center gap-2">
        <!-- DNS Status Button -->
        <button
          type="button"
          class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition"
          :class="
            dnsStatus.running
              ? 'border-emerald-500/30 bg-emerald-950/40 text-emerald-300 hover:bg-emerald-900/40'
              : 'border-amber-500/30 bg-amber-950/30 text-amber-300 hover:bg-amber-900/30'
          "
          title="ดู Local DNS Logs"
          @click="emit('open-dns')"
        >
          <Globe class="h-3.5 w-3.5" />
          <span class="hidden sm:inline">DNS :{{ dnsStatus.port || 53 }}</span>
          <span
            class="h-1.5 w-1.5 rounded-full"
            :class="dnsStatus.running ? 'bg-emerald-400' : 'bg-amber-400'"
          />
        </button>

        <!-- Unregistered Panel Button -->
        <button
          type="button"
          class="relative inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition"
          :class="
            stats.unregistered > 0
              ? 'border-amber-500/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
              : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
          "
          @click="emit('open-unregistered')"
        >
          <AlertTriangle
            class="h-3.5 w-3.5"
            :class="stats.unregistered > 0 ? 'text-amber-400 animate-pulse' : 'text-slate-400'"
          />
          <span class="hidden md:inline">เครื่องนอกระบบ</span>
          <span
            class="inline-flex min-w-[1.25rem] items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-bold"
            :class="
              stats.unregistered > 0
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-800 text-slate-400'
            "
          >
            {{ stats.unregistered }}
          </span>
        </button>

        <!-- Sound Toggle -->
        <button
          type="button"
          class="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-300 transition hover:bg-slate-800"
          :title="soundMuted ? 'เปิดเสียงแจ้งเตือน' : 'ปิดเสียงแจ้งเตือน'"
          @click="emit('toggle-sound')"
        >
          <VolumeX v-if="soundMuted" class="h-4 w-4 text-rose-400" />
          <Volume2 v-else class="h-4 w-4 text-emerald-400" />
        </button>

        <!-- Test Alarm -->
        <button
          type="button"
          class="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-300 transition hover:bg-slate-800"
          title="ทดสอบเสียงแจ้งเตือน Critical"
          @click="emit('test-alarm')"
        >
          <BellRing class="h-4 w-4 text-amber-400" />
        </button>

        <!-- Setup / Dashboard Toggle -->
        <button
          type="button"
          class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition"
          :class="
            activeView === 'setup'
              ? 'border-sky-500/50 bg-sky-500/20 text-sky-200'
              : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
          "
          @click="emit('toggle-setup')"
        >
          <Settings class="h-3.5 w-3.5" />
          <span class="hidden sm:inline">
            {{ activeView === 'setup' ? 'กลับ Dashboard' : 'ตั้งค่า' }}
          </span>
        </button>
      </div>
    </div>
  </header>
</template>
