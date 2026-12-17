import { Service, inject } from '@angular/core';
import { Api } from '../../generated/api/api';
import { listAuditLogs } from '../../generated/api/fn/audit/list-audit-logs';
import { PageAuditLog } from '../../generated/api/models/page-audit-log';

export interface AuditLogTargetFilter {
  targetType?: string;
  targetId?: number;
}

@Service()
export class AuditLogApiService {
  private readonly api = inject(Api);

  getAuditLogs(
    page: number,
    pageSize: number,
    keyword = '',
    action = '',
    cursor?: string,
    target?: AuditLogTargetFilter,
  ): Promise<PageAuditLog> {
    const normalizedKeyword = keyword.trim();
    const targetType = target?.targetType?.trim();
    return this.api.invoke(listAuditLogs, {
      ...(cursor ? { cursor } : { page }),
      pageSize,
      ...(normalizedKeyword ? { keyword: normalizedKeyword } : {}),
      ...(action ? { action } : {}),
      ...(targetType ? { targetType } : {}),
      ...(target?.targetId !== undefined ? { targetId: target.targetId } : {}),
    });
  }
}
