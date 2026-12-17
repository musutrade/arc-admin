import { Service, inject } from '@angular/core';
import { Api } from '../../generated/api/api';
import { listAuditLogs, ListAuditLogs$Params } from '../../generated/api/fn/audit/list-audit-logs';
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
    const params: ListAuditLogs$Params = {
      pageSize,
      ...buildTargetParams(target),
    };
    if (cursor) {
      params.cursor = cursor;
    } else {
      params.page = page;
    }
    const normalizedKeyword = keyword.trim();
    if (normalizedKeyword) {
      params.keyword = normalizedKeyword;
    }
    if (action) {
      params.action = action;
    }
    return this.api.invoke(listAuditLogs, params);
  }
}

function buildTargetParams(target?: AuditLogTargetFilter): Partial<ListAuditLogs$Params> {
  if (!target) {
    return {};
  }
  const params: Partial<ListAuditLogs$Params> = {};
  const targetType = target.targetType?.trim();
  if (targetType) {
    params.targetType = targetType;
  }
  if (target.targetId !== undefined) {
    params.targetId = target.targetId;
  }
  return params;
}
