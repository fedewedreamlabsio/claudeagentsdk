import { useWorkspaceSession as useWorkspaceSessionLegacy } from './useWorkspaceSessionLegacy.js';
import { useWorkspaceSession as useWorkspaceSessionRuns } from './useWorkspaceSessionRuns.js';

// Runner mode is preferred; WebSocket mode is legacy.
const shouldUseRuns = String(import.meta.env.VITE_USE_RUNS || '').toLowerCase() === 'true';

export const useWorkspaceSession = shouldUseRuns ? useWorkspaceSessionRuns : useWorkspaceSessionLegacy;
