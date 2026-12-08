import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ApiClient } from "../api/client";
import type { GrantLeaseInfo } from "../api/types";

/**
 * 拉取永久授权与活跃租约，并在收回后刷新相关缓存。
 * 传入 session 时只保留该会话的租约；不传则展示全部（默认策略视图）。
 */
export function useGrants(client: ApiClient, session?: string) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["grants"],
    queryFn: () => client.grants(),
    refetchInterval: 15000,
  });
  const revoke = useMutation({
    mutationFn: ({ key, scope }: { key: string; scope?: string }) =>
      client.revokeGrant(key, scope),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["grants"] }),
        queryClient.invalidateQueries({ queryKey: ["config"] }),
        queryClient.invalidateQueries({ queryKey: ["tools"] }),
      ]);
    },
  });
  const leases: GrantLeaseInfo[] = (query.data?.leases ?? []).filter(
    (lease) => !session || !lease.scope || lease.scope === session,
  );
  return { query, leases, revoke };
}
