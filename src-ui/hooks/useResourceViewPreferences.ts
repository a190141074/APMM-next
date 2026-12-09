// 修改日期：2026-12-08。资源页共用布局与排列；同时通知当前窗口和其他窗口，避免维护独立副本。
import { useSyncExternalStore } from "react";
import { initializeResourceViewPreferences, readResourceLayout, readResourceListOrder, resourceLayoutKey, resourceOrderKey, type ResourceLayout, type ResourceListOrder } from "../core/domain/resourcePresentation";
const changed = "apmm-resource-view-changed";
function subscribe(notify: () => void) {
  window.addEventListener(changed, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(changed, notify);
    window.removeEventListener("storage", notify);
  };
}
function save(key: string, value: string) {
  localStorage.setItem(key, value);
  window.dispatchEvent(new Event(changed));
}
export function useResourceViewPreferences(route: string, category = route) {
  initializeResourceViewPreferences(localStorage, route, category);
  const layout = useSyncExternalStore(subscribe, () => readResourceLayout(localStorage, route, category), () => readResourceLayout(localStorage, route, category));
  const order = useSyncExternalStore(subscribe, () => readResourceListOrder(localStorage, route), () => readResourceListOrder(localStorage, route));
  return { layout, order, setLayout: (next: ResourceLayout) => save(resourceLayoutKey, next), setOrder: (next: ResourceListOrder) => save(resourceOrderKey, next) };
}
