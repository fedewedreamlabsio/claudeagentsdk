const normalizeSlashCommandEntry = (entry) => {
  if (typeof entry === 'string') {
    return entry;
  }
  if (entry && typeof entry === 'object') {
    if (typeof entry.command === 'string') return entry.command;
    if (typeof entry.name === 'string') return entry.name;
    if (typeof entry.id === 'string') return entry.id;
  }
  return null;
};

export const normalizeSlashCommands = (commands) => {
  if (!Array.isArray(commands)) return [];
  const unique = new Set();
  const normalized = [];
  for (const entry of commands) {
    const raw = normalizeSlashCommandEntry(entry);
    if (!raw) continue;
    let trimmed = raw.trim();
    if (!trimmed) continue;
    if (!trimmed.startsWith('/')) {
      trimmed = `/${trimmed}`;
    }
    if (unique.has(trimmed)) continue;
    unique.add(trimmed);
    normalized.push(trimmed);
  }
  return normalized;
};

export const buildSlashSuggestions = (value, commands, limit = 8) => {
  const input = typeof value === 'string' ? value.replace(/^\s+/, '') : '';
  if (!input.startsWith('/')) return [];
  const token = input.split(/\s+/)[0] || '';
  if (!token.startsWith('/')) return [];
  const normalized = normalizeSlashCommands(commands);
  if (!normalized.length) return [];
  if (token === '/') return normalized.slice(0, limit);
  const lowered = token.toLowerCase();
  return normalized.filter((command) => command.toLowerCase().startsWith(lowered)).slice(0, limit);
};
