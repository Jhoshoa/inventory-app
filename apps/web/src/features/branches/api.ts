import { apiRequest, type ApiResult } from "@/lib/api/client";
import { getAuthToken } from "@/lib/auth/session";
import type { BranchList } from "./types";

export async function listBranches(): Promise<ApiResult<BranchList> | null> {
  const token = await getAuthToken();
  if (!token) return null;
  return apiRequest<BranchList>("/branches", { token });
}
