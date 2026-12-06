type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
function invoke(): Invoke | undefined {
  return (window as Window & {__TAURI_INTERNALS__?: {invoke: Invoke}}).__TAURI_INTERNALS__?.invoke;
}
export const nativeUsb = () => !!invoke();
export function usbStart(serial: string) { return invoke()!<void>("usb_trace_start", {serial:serial.trim() || null}); }
export function usbStop() { return invoke()!<{lines:string[]; dropped:number; exited:string|null}>("usb_trace_stop"); }
export function usbPoll() { return invoke()!<{lines:string[]; dropped:number; exited:string|null}>("usb_trace_poll"); }
