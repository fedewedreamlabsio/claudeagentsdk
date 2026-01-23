export async function extendSandboxTimeout(sandbox, extensionMs, log = null) {
  if (!sandbox || typeof sandbox.extendTimeout !== 'function') {
    return false;
  }
  if (!Number.isFinite(extensionMs) || extensionMs <= 0) {
    return false;
  }
  try {
    await sandbox.extendTimeout(extensionMs);
    if (log) {
      await log(`Extended sandbox timeout by ${extensionMs}ms`);
    }
    return true;
  } catch (error) {
    if (log) {
      const detail = error?.message || String(error);
      await log(`Failed to extend sandbox timeout: ${detail}`);
    }
    return false;
  }
}
