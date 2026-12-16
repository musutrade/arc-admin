-- Allow deleting empty departments even when historical append-only audit logs reference their ID,
-- and add partial indexes for bounded pruning of revoked/consumed authentication artifacts.

ALTER TABLE audit_logs
    DROP CONSTRAINT IF EXISTS audit_logs_department_id_fkey;

CREATE INDEX IF NOT EXISTS idx_auth_sessions_revoked_cleanup
    ON auth_sessions (revoked_at)
    WHERE revoked_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_auth_mfa_challenges_consumed_cleanup
    ON auth_mfa_challenges (consumed_at)
    WHERE consumed_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_auth_step_up_tokens_consumed_cleanup
    ON auth_step_up_tokens (consumed_at)
    WHERE consumed_at IS NOT NULL;
