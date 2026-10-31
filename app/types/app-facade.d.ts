export {}

declare global {
  interface Window {
    AppFacadeAlerts?: { postMessage(message: string): void }
  }
}
