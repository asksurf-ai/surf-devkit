// Only user installs with both a matching plugin ID and local marketplace qualify.
// A saved receipt lets the next run finish if the two removal commands are interrupted.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { TAG } from './release.mjs';

const ID = 'surf-devkit@surf-devkit';

export function localRelease(source, root) {
  if (typeof source !== 'string' || !path.isAbsolute(source) || !TAG.test(path.basename(source))) return false;
  try {
    return fs.realpathSync.native(path.dirname(source)) === root &&
      !fs.lstatSync(source, { throwIfNoEntry: false })?.isSymbolicLink();
  } catch {
    return false;
  }
}

function command(host, ...args) {
  return execFileSync(host, ['plugin', ...args], {
    cwd: process.env.HOME, timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8',
  });
}

export function scanPlugin(host, root, run = command) {
  const claude = host === 'claude';
  const remove = claude ? 'uninstall' : 'remove';
  const receipt = path.join(root, '.pending-' + host + '.json');
  const list = JSON.parse(run(host, 'list', '--json'));
  const markets = JSON.parse(run(host, 'marketplace', 'list', '--json'));
  const plugins = claude ? list.filter(p => p.id === ID) : list.installed.filter(p => p.installed && p.pluginId === ID);
  const matches = (claude ? markets : markets.marketplaces).filter(m => m.name === 'surf-devkit');
  const market = matches[0];
  const pending = fs.lstatSync(receipt, { throwIfNoEntry: false });
  if (!market && !plugins.length) {
    if (pending?.isFile()) fs.unlinkSync(receipt);
    return { status: 'absent' };
  }
  const source = claude ? market?.path : market?.marketplaceSource?.source;
  const local = claude ? market?.source === 'directory' : market?.marketplaceSource?.sourceType === 'local';
  let resume = false;
  if (pending?.isFile()) {
    try { resume = JSON.parse(fs.readFileSync(receipt))?.source === source; }
    catch { /* A damaged receipt cannot authorize a removal. */ }
  }
  const plugin = plugins[0];
  if (!local || matches.length !== 1 || !localRelease(source, root) ||
      (pending && !resume) || (!plugin && !resume) || plugins.length > 1 ||
      (plugin && (plugin.enabled !== true || (claude && plugin.scope !== 'user')))) {
    return { status: 'retained', note: `Check the source and scope. To remove manually, review ${host} plugin ${remove} ${ID} and ${host} plugin marketplace remove surf-devkit.` };
  }
  return {
    status: 'pending', source, installed: !!plugin,
    finish() {
      if (!resume) fs.writeFileSync(receipt, JSON.stringify({ source }), { flag: 'wx' });
      if (plugin) run(host, remove, ID);
      const next = scanPlugin(host, root, run);
      if (next.status !== 'absent') {
        if (next.status !== 'pending' || next.source !== source || next.installed) throw new Error('Plugin changed');
        run(host, 'marketplace', 'remove', 'surf-devkit');
        fs.unlinkSync(receipt);
      }
    },
  };
}
