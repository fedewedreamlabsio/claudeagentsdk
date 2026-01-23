import { Sandbox } from '@vercel/sandbox';

const SYSTEM_PACKAGES = (process.env.SNAPSHOT_SYSTEM_PACKAGES || 'curl ca-certificates').trim();
const NPM_PACKAGES = (process.env.SNAPSHOT_NPM_PACKAGES || '@anthropic-ai/claude-agent-sdk adm-zip').trim();
const GLOBAL_NPM_PACKAGES = (process.env.SNAPSHOT_GLOBAL_NPM_PACKAGES || '@anthropic-ai/claude-code').trim();

const VCPUS = Number.parseInt(process.env.SNAPSHOT_VCPUS || '2', 10) || 2;
const TIMEOUT_MS = Number.parseInt(process.env.SNAPSHOT_TIMEOUT_MS || '', 10) || 45 * 60 * 1000;

const TEAM_ID = (process.env.VERCEL_TEAM_ID || '').trim();
const PROJECT_ID = (process.env.VERCEL_PROJECT_ID || '').trim();
const TOKEN = (process.env.VERCEL_TOKEN || '').trim();

const sandboxOptions = {
  resources: { vcpus: VCPUS },
  timeout: TIMEOUT_MS,
  runtime: 'node22',
};

if (TEAM_ID && PROJECT_ID && TOKEN) {
  sandboxOptions.teamId = TEAM_ID;
  sandboxOptions.projectId = PROJECT_ID;
  sandboxOptions.token = TOKEN;
}

const runCommand = async (sandbox, command, cwd = '/vercel/sandbox') => {
  const result = await sandbox.runCommand({
    cmd: 'bash',
    args: ['-lc', command],
    cwd,
  });
  if (result?.wait) {
    const finished = await result.wait();
    if (finished.exitCode && finished.exitCode !== 0) {
      const stdout = await finished.stdout().catch(() => '');
      const stderr = await finished.stderr().catch(() => '');
      const detail = [stdout, stderr].filter(Boolean).join('\n').trim();
      throw new Error(detail || `Command failed: ${command}`);
    }
  }
};

const main = async () => {
  console.log('Creating sandbox for snapshot...');
  const sandbox = await Sandbox.create(sandboxOptions);

  try {
    if (SYSTEM_PACKAGES) {
      console.log(`Installing system packages: ${SYSTEM_PACKAGES}`);
      await runCommand(sandbox, `sudo dnf install -y ${SYSTEM_PACKAGES}`);
    }

    console.log('Ensuring /vercel/sandbox package.json exists');
    await runCommand(
      sandbox,
      'test -f /vercel/sandbox/package.json || npm init -y',
    );

    if (NPM_PACKAGES) {
      console.log(`Installing npm packages: ${NPM_PACKAGES}`);
      await runCommand(
        sandbox,
        `npm install ${NPM_PACKAGES}`,
      );
    }

    if (GLOBAL_NPM_PACKAGES) {
      console.log(`Installing global npm packages: ${GLOBAL_NPM_PACKAGES}`);
      await runCommand(
        sandbox,
        `sudo npm install -g ${GLOBAL_NPM_PACKAGES}`,
      );
    }

    await runCommand(sandbox, 'node --version');
    await runCommand(sandbox, 'claude --version');

    console.log('Snapshotting sandbox...');
    const snapshot = await sandbox.snapshot();
    console.log('Snapshot created:', snapshot.snapshotId);
    console.log('Set SANDBOX_SNAPSHOT_ID to this value in the runner environment.');
  } catch (error) {
    console.error('Snapshot creation failed:', error?.message || error);
    await sandbox.stop().catch(() => null);
    process.exit(1);
  }
};

main().catch((error) => {
  console.error('Snapshot script failed:', error?.message || error);
  process.exit(1);
});
