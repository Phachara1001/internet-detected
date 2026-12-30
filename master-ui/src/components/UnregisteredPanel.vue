<script setup>
import { ref, watch } from 'vue';
import {
  X,
  AlertTriangle,
  Check,
  EyeOff,
  Ban,
  Trash2,
  ShieldBan,
} from 'lucide-vue-next';
import { formatTime } from '../utils/formatters';

const props = defineProps({
  open: { type: Boolean, default: false },
  unregistered: { type: Array, required: true },
  blocked: { type: Array, required: true },
});

const emit = defineEmits(['close', 'approve', 'ignore', 'block', 'delete']);

const tab = ref('unregistered'); // 'unregistered' | 'blocked'
const nameInputs = ref({});

watch(
  () => props.unregistered,
  (list) => {
    for (const m of list) {
      if (nameInputs.value[m.id] === undefined) {
        nameInputs.value[m.id] = m.custom_name || '';
      }
    }
  },
  { immediate: true }
);

function handleApprove(machine) {
  const custom = nameInputs.value[machine.id];
  emit('approve', machine.id, custom !== undefined && custom.trim() ? custom.trim() : undefined);
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="fixed inset-0 z-40 flex justify-end">
      <!-- Backdrop -->
      <div
        class="absolute inset-0 bg-slate-950/70 backdrop-blur-xs"
        @click="emit('close')"
      />

      <!-- Drawer -->
      <aside
        class="relative z-10 flex h-full w-full max-w-md flex-col border-l border-slate-800 bg-slate-900 shadow-2xl"
      >
        <div class="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div class="flex items-center gap-2.5">
            <AlertTriangle class="h-5 w-5 text-amber-400" />
            <div>
              <h2 class="text-base font-bold text-slate-100">เครื่องนอกระบบ (Unregistered)</h2>
              <p class="text-[11px] text-slate-400">
                แยกจาก Grid หลักเพื่อป้องกันการเชื่อมต่อโดยไม่ได้รับอนุญาต
              </p>
            </div>
          </div>
          <button
            type="button"
            class="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
            @click="emit('close')"
          >
            <X class="h-5 w-5" />
          </button>
        </div>

        <!-- Tabs -->
        <div class="flex border-b border-slate-800 px-5 pt-2">
          <button
            type="button"
            class="border-b-2 px-3 py-2 text-xs font-semibold transition"
            :class="
              tab === 'unregistered'
                ? 'border-amber-400 text-amber-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            "
            @click="tab = 'unregistered'"
          >
            รออนุมัติ ({{ unregistered.length }})
          </button>
          <button
            type="button"
            class="border-b-2 px-3 py-2 text-xs font-semibold transition"
            :class="
              tab === 'blocked'
                ? 'border-rose-400 text-rose-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            "
            @click="tab = 'blocked'"
          >
            ถูกบล็อก ({{ blocked.length }})
          </button>
        </div>

        <!-- Content -->
        <div class="flex-1 overflow-y-auto p-4">
          <!-- Unregistered Tab -->
          <div v-if="tab === 'unregistered'" class="space-y-3">
            <div
              v-if="unregistered.length === 0"
              class="rounded-xl border border-dashed border-slate-700 py-12 text-center text-sm text-slate-400"
            >
              ไม่มีเครื่องนอกระบบที่รอตรวจสอบ
            </div>

            <div
              v-for="m in unregistered"
              :key="m.id"
              class="rounded-xl border border-amber-500/30 bg-slate-950/70 p-4"
            >
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <div class="truncate text-sm font-bold text-slate-100">{{ m.hostname }}</div>
                  <div class="mt-0.5 font-mono text-xs text-sky-300">{{ m.ip_address || '-' }}</div>
                  <div class="font-mono text-[10px] text-slate-500">{{ m.mac_address }}</div>
                  <div class="truncate font-mono text-[10px] text-slate-600" :title="m.machine_uuid">
                    UUID: {{ m.machine_uuid }}
                  </div>
                </div>
                <span class="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                  {{ formatTime(m.last_seen) }}
                </span>
              </div>

              <div class="mt-3">
                <input
                  v-model="nameInputs[m.id]"
                  type="text"
                  placeholder="ตั้งชื่อก่อน Approve (ไม่บังคับ)"
                  class="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div class="mt-3 grid grid-cols-3 gap-2">
                <button
                  type="button"
                  class="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500"
                  @click="handleApprove(m)"
                >
                  <Check class="h-3.5 w-3.5" />
                  Approve
                </button>
                <button
                  type="button"
                  class="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
                  @click="emit('ignore', m.id)"
                >
                  <EyeOff class="h-3.5 w-3.5" />
                  Ignore
                </button>
                <button
                  type="button"
                  class="inline-flex items-center justify-center gap-1 rounded-lg bg-rose-600/90 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-500"
                  @click="emit('block', m.id)"
                >
                  <Ban class="h-3.5 w-3.5" />
                  Block
                </button>
              </div>
            </div>
          </div>

          <!-- Blocked Tab -->
          <div v-else class="space-y-3">
            <div
              v-if="blocked.length === 0"
              class="rounded-xl border border-dashed border-slate-700 py-12 text-center text-sm text-slate-400"
            >
              ไม่มีเครื่องที่ถูกบล็อก
            </div>

            <div
              v-for="m in blocked"
              :key="m.id"
              class="rounded-xl border border-rose-500/30 bg-rose-950/20 p-4"
            >
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5 text-sm font-bold text-rose-200">
                    <ShieldBan class="h-4 w-4 text-rose-400" />
                    <span class="truncate">{{ m.custom_name || m.hostname }}</span>
                  </div>
                  <div class="mt-0.5 font-mono text-xs text-slate-300">{{ m.ip_address || '-' }}</div>
                  <div class="font-mono text-[10px] text-slate-500">{{ m.mac_address }}</div>
                </div>
              </div>
              <div class="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  class="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
                  @click="emit('approve', m.id)"
                >
                  <Check class="h-3.5 w-3.5" />
                  ปลดบล็อก & Approve
                </button>
                <button
                  type="button"
                  class="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-400 hover:bg-slate-700 hover:text-rose-300"
                  title="ลบรายการ"
                  @click="emit('delete', m.id)"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </aside>
    </div>
  </Teleport>
</template>
