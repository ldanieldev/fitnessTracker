// A completion this late means the page was frozen, and AppFacade's notification has already fired.
const LATE_COMPLETION_MS = 2000

export default defineNuxtPlugin(() => {
  const timer = useRestTimer()
  const toast = useToast()
  timer.onComplete((lateMs) => {
    if (navigator.vibrate && lateMs <= LATE_COMPLETION_MS) navigator.vibrate([800, 200, 800, 200, 800])
    toast.add({ title: 'Rest complete!', icon: 'i-lucide-timer', color: 'success' })
  })
  return { provide: { restTimer: timer } }
})
