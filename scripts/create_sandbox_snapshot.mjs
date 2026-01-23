import { Sandbox } from '@vercel/sandbox';

const SYSTEM_PACKAGES = (process.env.SNAPSHOT_SYSTEM_PACKAGES || 'curl ca-certificates').trim();
const NPM_PACKAGES = (process.env.SNAPSHOT_NPM_PACKAGES || '@anthropic-ai/claude-agent-sdk adm-zip').trim();
const GLOBAL_NPM_PACKAGES = (process.env.SNAPSHOT_GLOBAL_NPM_PACKAGES || '@anthropic-ai/claude-code').trim();

const UPDATE_VERCEL_ENV = ['1', 'true', 'yes'].includes(
  String(process.env.SNAPSHOT_UPDATE_VERCEL || '').toLowerCase(),
);
const DRY_RUN = ['1', 'true', 'yes'].includes(
  String(process.env.DRY_RUN || '').toLowerCase(),
);

const VCPUS = Number.parseInt(process.env.SNAPSHOT_VCPUS || '2', 10) || 2;
const TIMEOUT_MS = Number.parseInt(process.env.SNAPSHOT_TIMEOUT_MS || '', 10) || 45 * 60 * 1000;

const TEAM_ID = (process.env.VERCEL_TEAM_ID || '').trim();
const PROJECT_ID = (process.env.VERCEL_PROJECT_ID || '').trim();
const TOKEN = (process.env.VERCEL_TOKEN || '').trim();
const ENV_KEY = (process.env.VERCEL_ENV_KEY || 'SANDBOX_SNAPSHOT_ID').trim();
const ENV_TARGETS = (process.env.VERCEL_ENV_TARGET || 'production')
  .split(',')
  .map((target) => target.trim())
  .filter(Boolean);
const ENV_TYPE = (process.env.VERCEL_ENV_TYPE || 'encrypted').trim();
const DEPLOY_HOOK_URL = (process.env.VERCEL_DEPLOY_HOOK_URL || '').trim();
const DEPLOY_HOOK_METHOD = (process.env.VERCEL_DEPLOY_HOOK_METHOD || 'POST').toUpperCase();
const SHOULD_REDEPLOY = !['0', 'false', 'no'].includes(
  String(process.env.VERCEL_REDEPLOY || '').toLowerCase(),
);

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

const commandExists = async (sandbox, command) => {
  try {
    await runCommand(sandbox, `command -v ${command}`);
    return true;
  } catch {
    return false;
  }
};

const apiBase = 'https://api.vercel.com';

const apiFetch = async (path, options = {}) => {
  const url = new URL(`${apiBase}${path}`);
  if (TEAM_ID) {
    url.searchParams.set('teamId', TEAM_ID);
  }
  const resp = await fetch(url.toString(), {
    ...options,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(`Vercel API ${resp.status}: ${text}`);
  }
  if (resp.status === 204) {
    return null;
  }
  return resp.json();
};

const triggerDeployHook = async () => {
  if (!DEPLOY_HOOK_URL) {
    return false;
  }
  const resp = await fetch(DEPLOY_HOOK_URL, { method: DEPLOY_HOOK_METHOD });
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(`Vercel deploy hook ${resp.status}: ${text}`);
  }
  return true;
};

const upsertEnvVar = async (snapshotId) => {
  if (!PROJECT_ID || !TOKEN) {
    throw new Error('VERCEL_PROJECT_ID and VERCEL_TOKEN are required to update env vars');
  }
  const envs = await apiFetch(`/v9/projects/${PROJECT_ID}/env`);
  const entries = Array.isArray(envs?.envs) ? envs.envs : [];
  const matching = entries.find((env) => env.key === ENV_KEY);
  const payload = {
    key: ENV_KEY,
    value: snapshotId,
    type: ENV_TYPE,
    target: matching?.target || ENV_TARGETS,
  };

  if (matching?.id || matching?.uid) {
    const envId = matching.id || matching.uid;
    await apiFetch(`/v9/projects/${PROJECT_ID}/env/${envId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    return { updated: true, envId };
  }

  const created = await apiFetch(`/v9/projects/${PROJECT_ID}/env`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return { created: true, envId: created?.id || created?.uid };
};

const redeployLatest = async () => {
  if (!PROJECT_ID || !TOKEN) {
    throw new Error('VERCEL_PROJECT_ID and VERCEL_TOKEN are required to redeploy');
  }
  let deployments;
  try {
    console.log('Fetching latest deployment via /v6/deployments');
    deployments = await apiFetch(`/v6/deployments?projectId=${PROJECT_ID}&limit=1`);
  } catch (error) {
    console.warn('Failed to list deployments via /v6. Retrying with /v13.', error?.message || error);
    deployments = await apiFetch(`/v13/deployments?projectId=${PROJECT_ID}&limit=1`);
  }
  const list = Array.isArray(deployments?.deployments) ? deployments.deployments : [];
  const latest = list[0];
  const candidateIds = [latest?.uid, latest?.id].filter(Boolean);
  if (!candidateIds.length) {
    throw new Error('No deployment found to redeploy');
  }
  const redeployPaths = [
    (id) => `/v13/deployments/${id}/redeploy`,
    (id) => `/v6/deployments/${id}/redeploy`,
  ];
  let lastError;
  for (const deploymentId of candidateIds) {
    for (const redeployPath of redeployPaths) {
      try {
        console.log(`Redeploy attempt: ${redeployPath(deploymentId)}`);
        await apiFetch(redeployPath(deploymentId), { method: 'POST' });
        return deploymentId;
      } catch (error) {
        lastError = error;
      }
    }
  }
  throw lastError || new Error('Redeploy failed');
};

const main = async () => {
  console.log('Creating sandbox for snapshot...');
  const sandbox = await Sandbox.create(sandboxOptions);

  try {
    if (SYSTEM_PACKAGES) {
      const packages = SYSTEM_PACKAGES.split(/\s+/).filter(Boolean);
      const hasCurl = await commandExists(sandbox, 'curl');
      const filtered = hasCurl
        ? packages.filter((pkg) => pkg !== 'curl')
        : packages;
      if (filtered.length) {
        console.log(`Installing system packages: ${filtered.join(' ')}`);
        await runCommand(sandbox, `sudo dnf install -y ${filtered.join(' ')}`);
      } else {
        console.log('System packages already present. Skipping dnf install.');
      }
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

    if (UPDATE_VERCEL_ENV) {
      if (DRY_RUN) {
        console.log('[dry-run] Would update Vercel env', ENV_KEY, 'targets:', ENV_TARGETS.join(','));
        if (SHOULD_REDEPLOY) {
          console.log('[dry-run] Would redeploy latest deployment');
        }
      } else {
        console.log('Updating Vercel env...');
        const result = await upsertEnvVar(snapshot.snapshotId);
        if (result.updated) {
          console.log('Updated env var', ENV_KEY);
        } else if (result.created) {
          console.log('Created env var', ENV_KEY);
        }

        if (SHOULD_REDEPLOY) {
          try {
            if (DEPLOY_HOOK_URL) {
              console.log('Triggering Vercel deploy hook...');
              await triggerDeployHook();
              console.log('Deploy hook triggered.');
            } else {
              console.log('Redeploying latest deployment...');
              const deploymentId = await redeployLatest();
              console.log('Redeploy triggered:', deploymentId);
            }
          } catch (error) {
            const message = error?.message || String(error);
            if (!DEPLOY_HOOK_URL && message.includes('404')) {
              console.warn(
                'Redeploy endpoint not available. Add VERCEL_DEPLOY_HOOK_URL to automate redeploys.',
              );
            } else {
              throw error;
            }
          }
        }
      }
    }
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
