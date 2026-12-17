/** 数据模型定义 —— RBAC Control Center */

import { UserMfaMethod } from '../generated/api/models/user-mfa-method';

export type UserStatus = 'active' | 'inactive' | 'suspended';

export interface User {
  id: string;
  username: string;
  name: string;
  email: string;
  departmentId: number | null;
  roles: string[];
  mfaEnabled: boolean;
  mfaMethods: readonly UserMfaMethod[];
  status: UserStatus;
  lastLogin: string | null;
  createdAt: string;
  avatarColor: string; // 头像配色序号（1 到 7）
}

export type PermissionType = 'menu' | 'button' | 'api';
export type DataScope = 'all' | 'organization' | 'department_and_children' | 'department' | 'self';

export interface Permission {
  id: string;
  name: string;
  code: string;
  type: PermissionType;
  description: string;
}

export interface PermissionGroup {
  id: string;
  code: string;
  name: string;
  icon: string;
  permissions: Permission[];
}

export interface Role {
  id: string;
  code: string;
  name: string;
  category: string;
  icon: string;
  color: 'primary' | 'warning' | 'success' | 'danger' | 'neutral';
  description: string;
  dataScope: DataScope;
  members: number;
  permissionGroupIds: string[];
  isActive: boolean;
}

export interface RolePermissionRow {
  roleId: string;
  roleCode: string;
  roleName: string;
  icon: Role['icon'];
  color: Role['color'];
  usersAssigned: number;
  active: boolean;
  groupIds: string[];
}

export type StatCardChart =
  | { kind: 'area'; points: readonly number[] }
  | { kind: 'ring'; ratio: number }
  | { kind: 'bars'; points: readonly number[] }
  | { kind: 'bar'; ratio: number };

export interface StatCard {
  label: string;
  value: string;
  unit?: string;
  subtitle?: string;
  ratio?: number; // 占总数的比例，无法计算时不显示
  trend?: string;
  trendTone?: 'success' | 'warning' | 'danger';
  icon?: string;
  pulse?: boolean;
  chart?: StatCardChart;
}
