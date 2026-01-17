import os
import sys
from pathlib import Path

import pytest

root = Path(__file__).resolve().parents[1]
src_path = root / "src"
if str(src_path) not in sys.path:
    sys.path.insert(0, str(src_path))

os.environ.setdefault("RESEND_API_KEY", "test-resend-key")
os.environ.setdefault("RESEND_FROM", "reports@example.com")

from claudeagentsdk import config  # noqa: E402

config.get_settings.cache_clear()


@pytest.fixture
def anyio_backend():
    return "asyncio"
