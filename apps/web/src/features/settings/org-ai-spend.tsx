'use client';

import { AiSpendPanel } from '@/features/admin/admin-ai-spend';
import { useSession } from '@/features/shell/session-context';
import { hiringApi } from '@/lib/api/hiring';

/** Gasto de IA de la propia empresa. La API solo se lo responde a un OWNER. */
export function OrgAiSpend() {
  const { organization } = useSession();
  return (
    <AiSpendPanel
      scope="org"
      base="/app/settings/ai-spend"
      cacheKey={`org:${organization.id}:ai-spend`}
      load={(query, signal) => hiringApi.getAiSpend(organization.id, query, signal)}
    />
  );
}
