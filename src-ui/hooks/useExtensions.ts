import { useQuery } from "@tanstack/react-query";
import { IPC } from "../core/ipc/commands";
import {
  listExtensions,
  readExtensionSettings,
} from "../core/services/extensions";

export const extensionInventoryKey = [IPC.extension_list] as const;
export const extensionSettingsKey = (id: string) =>
  [IPC.extension_settings, id] as const;

export function useExtensions() {
  return useQuery({
    queryKey: extensionInventoryKey,
    queryFn: listExtensions,
    retry: false,
  });
}

export function useExtensionSettings(id: string, enabled = true) {
  return useQuery({
    queryKey: extensionSettingsKey(id),
    queryFn: () => readExtensionSettings(id),
    enabled,
    retry: false,
  });
}
