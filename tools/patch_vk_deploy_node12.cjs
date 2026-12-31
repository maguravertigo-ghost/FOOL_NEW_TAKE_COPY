// The VK deploy package declares support for Node >=8.10, but its current
// release ships optional-chaining syntax that Node 12 (used on Windows 7) cannot parse.
// Rewrite only the known optional/nullish-coalescing expressions before invoking the CLI.
const fs = require('fs');
const path = require('path');

const patches = [
  {
    file: 'node_modules/@vkontakte/vk-miniapps-deploy/index.js',
    from: 'getProxyAgent() || options?.agent',
    to: 'getProxyAgent() || (options && options.agent)',
  },
  {
    file: 'node_modules/https-proxy-agent/dist/index.js',
    from: 'opts?.headers ?? {}',
    to: '(opts && opts.headers) || {}',
  },
  {
    file: 'node_modules/agent-base/dist/index.js',
    from: 'this[INTERNAL].defaultPort ??',
    to: 'this[INTERNAL].defaultPort != null ? this[INTERNAL].defaultPort :',
  },
  {
    file: 'node_modules/agent-base/dist/index.js',
    from: 'this[INTERNAL].protocol ??',
    to: 'this[INTERNAL].protocol != null ? this[INTERNAL].protocol :',
  },
  {
    file: 'node_modules/@vkontakte/vk-miniapps-deploy/index.js',
    from: 'throw new Error(`HTTP ${response.status}: ${response.statusText}`);',
    to: "throw new Error('HTTP ' + response.status + ': ' + response.statusText + (response.status === 401 ? ' - ' + await response.clone().text() : ''));",
  },
];

for (const patch of patches) {
  const filename = path.resolve(__dirname, '..', patch.file);
  if (!fs.existsSync(filename)) {
    console.error(`[vk-deploy-compat] Missing expected dependency file: ${patch.file}`);
    process.exit(1);
  }
  const source = fs.readFileSync(filename, 'utf8');
  if (!source.includes(patch.from)) {
    if (source.includes(patch.to)) continue;
    console.error(`[vk-deploy-compat] Dependency changed; refusing unknown patch: ${patch.file}`);
    process.exit(1);
  }
  fs.writeFileSync(filename, source.split(patch.from).join(patch.to), 'utf8');
}

console.log('[vk-deploy-compat] Applied Node 12 syntax compatibility patch.');
