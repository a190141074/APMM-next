// 预设详情随目录同步失效重读，持久内容由后端维护。
// Modified by OpenAI - 2026-12-10。
import { useQuery } from "@tanstack/react-query";
import { managementService } from "../core/services/management";
export function usePresetDetail(id: string, catalogRevision?: string) {
  return useQuery({
    queryKey: ["preset-detail", id, catalogRevision],
    queryFn: () => managementService.detail(id, catalogRevision),
    enabled: !!id,
    retry: false,
  });
}
export function usePresetService() {
  return managementService;
}
