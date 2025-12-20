import pytest

from claudeagentsdk import config


@pytest.fixture(autouse=True)
def clear_settings_cache(monkeypatch):
    config.get_settings.cache_clear()
    monkeypatch.setenv("FERNET_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
    yield
    config.get_settings.cache_clear()


def test_get_settings_derives_fernet_key_when_missing(monkeypatch):
    monkeypatch.delenv("FERNET_KEY", raising=False)
    monkeypatch.setenv("JWT_SECRET_KEY", "config-test-secret")

    settings = config.get_settings()
    assert settings.fernet_key


def test_get_settings_requires_secret(monkeypatch):
    monkeypatch.setenv("JWT_SECRET_KEY", "change-me")

    with pytest.raises(RuntimeError):
        config.get_settings()


def test_runtime_warnings_detect_missing_dependencies(monkeypatch, tmp_path):
    monkeypatch.setenv("JWT_SECRET_KEY", "config-test-secret")
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'db' / 'app.db'}")
    monkeypatch.setenv("CLAUDE_CLI_PATH", str(tmp_path / "bin" / "claude"))
    monkeypatch.setenv("EXTRA_CORS_ORIGINS", "https://example.com/, https://foo.dev ")

    settings = config.get_settings()

    warnings = config.runtime_warnings(settings)
    assert any("Claude CLI not found" in message for message in warnings)
    assert any("SQLite parent directory missing" in message for message in warnings)
    assert settings.extra_cors_origins == ["https://example.com", "https://foo.dev"]
