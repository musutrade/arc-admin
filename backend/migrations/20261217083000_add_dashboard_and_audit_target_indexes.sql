-- Support dashboard activity/new-user/MFA metrics and exact audit target filtering.

CREATE INDEX IF NOT EXISTS idx_audit_logs_target
    ON audit_logs (target_type, target_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_login_success_created_at
    ON audit_logs (created_at DESC, actor_user_id)
    WHERE action = 'auth.login.success' AND actor_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_users_created_at_active
    ON users (created_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_user_mfa_settings_totp_enabled
    ON user_mfa_settings (user_id)
    WHERE totp_enabled_at IS NOT NULL;
