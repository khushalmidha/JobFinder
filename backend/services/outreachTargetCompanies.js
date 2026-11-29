const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { parse } = require('csv-parse/sync');

const supplied = readFileSync(join(__dirname, '../data/outreach_target_companies.csv'), 'utf8');
const priorityList = parse(supplied, { columns: true, bom: true, skip_empty_lines: true, trim: true });
const normalize = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function includeOutreachTargets(rows) {
  const byName = new Map(priorityList.map(row => [normalize(row.company), row]));
  const seen = new Set();
  const updated = rows.map(row => {
    const key = normalize(row.company), target = byName.get(key);
    if (!target || row.region !== 'India') return row;
    seen.add(key);
    return { ...row, outreachPriority: Number(target.priority) };
  });

  // Supplied domains, compensation and careers hints are research inputs.
  // Unmatched rows stay in the portal-mapping backlog.
  for (const [key, target] of byName) {
    if (!seen.has(key)) updated.push({ company: target.company, region: 'India', priority: 0, outreachPriority: Number(target.priority) });
  }
  return updated;
}

module.exports = { includeOutreachTargets };
