import { IPC } from "../ipc/commands";
import type { ExtensionManifest } from "../ipc/generated/ExtensionManifest";
import type { ExtensionSettingValue } from "../ipc/generated/ExtensionSettingValue";
import { appService } from "./app";

export function listExtensions() {
  return appService.command<ExtensionManifest[]>(IPC.extension_list);
}

export function installExtension(path: string) {
  return appService.command<ExtensionManifest>(IPC.extension_install, { path });
}

export function uninstallExtension(id: string) {
  return appService.command<void>(IPC.extension_uninstall, { id });
}

export function readExtensionSettings(id: string) {
  return appService.command<Record<string, ExtensionSettingValue>>(
    IPC.extension_settings,
    { id },
  );
}

export function saveExtensionSetting(
  id: string,
  key: string,
  value: ExtensionSettingValue,
) {
  return appService.command<Record<string, ExtensionSettingValue>>(
    IPC.extension_save_setting,
    { id, key, value },
  );
}
