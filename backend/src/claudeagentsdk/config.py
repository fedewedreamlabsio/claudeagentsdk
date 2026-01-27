from functools import lru_cache
from pathlib import Path
from typing import List

import base64

from pydantic import Field, ValidationError, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    database_url: str = Field(default="sqlite:///./app.db")
    jwt_secret_key: str = Field(..., alias="JWT_SECRET_KEY")
    jwt_algorithm: str = Field(default="HS256")
    access_token_expire_minutes: int = Field(default=60 * 24)
    workspace_root: str = Field(default_factory=lambda: str(Path(__file__).resolve().parents[2]))
    claude_cli_path: str = Field(default="/app/node_modules/.bin/claude")
    clerk_secret_key: str | None = Field(default=None, alias="CLERK_SECRET_KEY")
    clerk_api_base_url: str = Field(default="https://api.clerk.com", alias="CLERK_API_BASE_URL")
    clerk_test_mode: bool = Field(default=False, alias="CLERK_TEST_MODE")
    require_byok: bool = Field(default=True, alias="BYOK_REQUIRED")
    fernet_key: str = Field(..., alias="FERNET_KEY")
    runner_token: str | None = Field(default=None, alias="RUNNER_TOKEN")
    runner_invoke_token: str | None = Field(default=None, alias="RUNNER_INVOKE_TOKEN")
    runner_dispatch_url: str | None = Field(default=None, alias="RUNNER_DISPATCH_URL")
    resend_api_key: str | None = Field(default=None, alias="RESEND_API_KEY")
    resend_from: str | None = Field(default=None, alias="RESEND_FROM")
    snapshot_max_mb: int = Field(default=50, alias="SNAPSHOT_MAX_MB")
    snapshot_exclude_dirs_raw: str | None = Field(default=None, alias="SNAPSHOT_EXCLUDE_DIRS")
    extra_cors_origins_raw: str | None = Field(default=None, alias="EXTRA_CORS_ORIGINS")
    ephemeral_ttl_hours: int = Field(default=24, alias="EPHEMERAL_TTL_HOURS")
    permitted_static_extensions: List[str] = Field(
        default=[
            ".py",
            ".js",
            ".ts",
            ".tsx",
            ".jsx",
            ".json",
            ".md",
            ".txt",
            ".html",
            ".css",
            ".yml",
            ".yaml",
            ".toml",
        ]
    )

    @field_validator("workspace_root")
    @classmethod
    def _normalize_workspace_root(cls, value: str) -> str:
        return str(Path(value).resolve())

    @field_validator("claude_cli_path")
    @classmethod
    def _expand_cli_path(cls, value: str) -> str:
        return str(Path(value).expanduser())

    @field_validator("jwt_secret_key")
    @classmethod
    def _ensure_secret_key(cls, value: str) -> str:
        if not value or value.strip() == "change-me":
            raise ValueError("JWT_SECRET_KEY must be provided and cannot use the default placeholder")
        return value

    @field_validator("fernet_key")
    @classmethod
    def _ensure_fernet_key(cls, value: str) -> str:
        try:
            decoded = base64.urlsafe_b64decode(value)
        except Exception as exc:  # pragma: no cover - invalid base64
            raise ValueError("FERNET_KEY must be a base64-encoded 32-byte key") from exc

        if len(decoded) != 32:
            raise ValueError("FERNET_KEY must decode to exactly 32 bytes")
        return value

    @field_validator("snapshot_max_mb")
    @classmethod
    def _ensure_snapshot_max_mb(cls, value: int) -> int:
        if value <= 0:
            raise ValueError("SNAPSHOT_MAX_MB must be positive")
        return value

    @field_validator("ephemeral_ttl_hours")
    @classmethod
    def _ensure_ephemeral_ttl_hours(cls, value: int) -> int:
        if value <= 0:
            raise ValueError("EPHEMERAL_TTL_HOURS must be positive")
        return value

    @property
    def extra_cors_origins(self) -> List[str]:
        raw = self.extra_cors_origins_raw
        if not raw:
            return []
        origins: List[str] = []
        for entry in raw.split(","):
            cleaned = entry.strip()
            if cleaned.endswith("/") and len(cleaned) > len("https://"):
                cleaned = cleaned.rstrip("/")
            if cleaned:
                origins.append(cleaned)
        return origins

    @property
    def snapshot_exclude_dirs(self) -> List[str]:
        raw = self.snapshot_exclude_dirs_raw
        if not raw:
            return []
        entries: List[str] = []
        for entry in raw.split(","):
            cleaned = entry.strip()
            if cleaned:
                entries.append(cleaned)
        return entries

    @model_validator(mode="after")
    def _validate_workspace(self) -> "Settings":
        workspace = Path(self.workspace_root)
        if not workspace.exists():
            # Create the workspace directory if it doesn't exist (for Railway/production)
            try:
                workspace.mkdir(parents=True, exist_ok=True)
            except Exception as e:
                raise ValueError(f"workspace_root does not exist and cannot be created: {workspace}. Error: {e}")
        return self


@lru_cache
def get_settings() -> Settings:
    try:
        return Settings()
    except ValidationError as exc:  # pragma: no cover - catastrophic misconfiguration
        raise RuntimeError("Invalid application configuration") from exc


def runtime_warnings(settings: Settings) -> List[str]:
    warnings: List[str] = []
    cli_path = Path(settings.claude_cli_path)
    if not cli_path.exists():
        warnings.append(f"Claude CLI not found at {cli_path}. Live tool execution will fail until it is installed.")

    db_url = settings.database_url
    if db_url.startswith("sqlite"):
        db_path = Path(db_url.replace("sqlite:///", "")).resolve()
        db_parent = db_path.parent
        if not db_parent.exists():
            warnings.append(f"SQLite parent directory missing: {db_parent}")

    if settings.resend_api_key and not settings.resend_from:
        warnings.append("RESEND_FROM is not configured; schedule email delivery will be disabled.")
    if settings.resend_from and not settings.resend_api_key:
        warnings.append("RESEND_API_KEY is not configured; schedule email delivery will be disabled.")

    return warnings
