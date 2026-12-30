<script setup>
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
  Eye,
  Check,
} from 'lucide-vue-next';

defineProps({
  toasts: { type: Array, required: true },
});

const emit = defineEmits(['dismiss', 'inspect', 'acknowledge']);

function levelClasses(level) {
  switch (level) {
    case 'critical':
      return 'border-rose-500/70 bg-rose-950/95 text-rose-100 shadow-rose-950/60';
    case 'warning':
      return 'border-amber-500/60 bg-amber-950/95 text-amber-100 shadow-amber-950/50';
    case 'success':
      return 'border-emerald-500/60 bg-emerald-950/95 text-emerald-100 shadow-emerald-950/50';
    default:
      return 'border-sky-500/50 bg-slate-900/95 text-slate-100 shadow-slate-950/60';
  }
}
</script>

<template>
  <div
    class="pointer-events-none fixed right-4 top-[4.75rem] z-50 flex w-full max-w-sm flex-col gap-2.5"
  >
    <TransitionGroup
      enter-active-class="transition duration-200 ease-out"
      enter-from-class="translate-x-8 opacity-0"
      enter-to-class="translate-x-0 opacity-100"
      leave-active-class="transition duration-150 ease-in"
      leave-from-class="translate-x-0 opacity-100"
      leave-to-class="translate-x-8 opacity-0"
    >
      <div
        v-for="toast in toasts"
        :key="toast.id"
        class="pointer-events-auto rounded-xl border p-3.5 shadow-xl backdrop-blur-md"
        :class="levelClasses(toast.level)"
      >
        <div class="flex items-start gap-2.5">
          <AlertOctagon
            v-if="toast.level === 'critical'"
            class="mt-0.5 h-5 w-5 shrink-0 text-rose-400 animate-pulse"
          />
          <AlertTriangle
            v-else-if="toast.level === 'warning'"
            class="mt-0.5 h-5 w-5 shrink-0 text-amber-400"
          />
          <CheckCircle2
            v-else-if="toast.level === 'success'"
            class="mt-0.5 h-5 w-5 shrink-0 text-emerald-400"
          />
          <Info v-else class="mt-0.5 h-5 w-5 shrink-0 text-sky-400" />

          <div class="min-w-0 flex-1">
            <p class="text-sm font-semibold leading-snug">{{ toast.title }}</p>
            <p v-if="toast.message" class="mt-0.5 break-words text-xs opacity-85">
              {{ toast.message }}
            </p>
            <div v-if="toast.showInspect || toast.showAck" class="mt-2.5 flex items-center gap-2">
              <button
                v-if="toast.showInspect && toast.machineId"
                type="button"
                class="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 text-[11px] font-medium hover:bg-white/20"
                @click="emit('inspect', toast.machineId)"
              >
                <Eye class="h-3 w-3" />
                ตรวจสอบ
              </button>
              <button
                v-if="toast.showAck && toast.machineId"
                type="button"
                class="inline-flex items-center gap-1 rounded-md bg-rose-500 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-400"
                @click="emit('acknowledge', toast.machineId)"
              >
                <Check class="h-3 w-3" />
                Acknowledge
              </button>
            </div>
          </div>

          <button
            type="button"
            class="shrink-0 rounded-md p-0.5 opacity-70 transition hover:bg-white/10 hover:opacity-100"
            @click="emit('dismiss', toast.id)"
          >
            <X class="h-4 w-4" />
          </button>
        </div>
      </div>
    </TransitionGroup>
  </div>
</template>
