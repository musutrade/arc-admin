//! Authenticated actor identity and row-level data-scope contract.

use std::collections::BTreeSet;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DataScope {
    All,
    Organization,
    DepartmentAndChildren,
    Department,
    SelfOnly,
}

impl DataScope {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::All => "all",
            Self::Organization => "organization",
            Self::DepartmentAndChildren => "department_and_children",
            Self::Department => "department",
            Self::SelfOnly => "self",
        }
    }

    pub fn from_database(value: &str) -> Option<Self> {
        match value {
            "all" => Some(Self::All),
            "organization" => Some(Self::Organization),
            "department_and_children" => Some(Self::DepartmentAndChildren),
            "department" => Some(Self::Department),
            "self" => Some(Self::SelfOnly),
            _ => None,
        }
    }

    const fn rank(self) -> u8 {
        match self {
            Self::All => 4,
            Self::Organization => 3,
            Self::DepartmentAndChildren => 2,
            Self::Department => 1,
            Self::SelfOnly => 0,
        }
    }

    pub const fn can_grant(self, requested: Self) -> bool {
        self.rank() >= requested.rank()
    }
}

#[derive(Debug, Clone)]
pub struct ActorContext {
    pub user_id: i64,
    pub session_id: i64,
    pub organization_id: i64,
    pub department_id: Option<i64>,
    pub data_scope: DataScope,
    pub permission_codes: BTreeSet<String>,
}

impl ActorContext {
    pub fn has_permission(&self, code: &str) -> bool {
        self.permission_codes.contains(code)
    }

    pub const fn can_create_peer(&self) -> bool {
        !matches!(self.data_scope, DataScope::SelfOnly)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn data_scope_database_codes_are_explicit() {
        for scope in [
            DataScope::All,
            DataScope::Organization,
            DataScope::DepartmentAndChildren,
            DataScope::Department,
            DataScope::SelfOnly,
        ] {
            assert_eq!(DataScope::from_database(scope.as_str()), Some(scope));
        }
        assert_eq!(DataScope::from_database("unknown"), None);
    }

    #[test]
    fn data_scope_grants_cannot_exceed_actor_scope() {
        let scopes = [
            DataScope::All,
            DataScope::Organization,
            DataScope::DepartmentAndChildren,
            DataScope::Department,
            DataScope::SelfOnly,
        ];
        for (actor_idx, actor_scope) in scopes.iter().enumerate() {
            for (requested_idx, requested_scope) in scopes.iter().enumerate() {
                assert_eq!(
                    actor_scope.can_grant(*requested_scope),
                    actor_idx <= requested_idx
                );
            }
        }
    }
}
