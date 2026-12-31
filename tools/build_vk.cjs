// Node 12-compatible VK static build (for the Windows 7 development machine).
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'vk_build');
const staticRoots = ['index.html', 'favicon.ico', 'card_constructor.css', 'css', 'js', 'assets', 'promo', 'vendor'];

function removeTree(target) {
  if (!fs.existsSync(target)) return;
  const stat = fs.lstatSync(target);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    fs.unlinkSync(target);
    return;
  }
  for (const name of fs.readdirSync(target)) removeTree(path.join(target, name));
  fs.rmdirSync(target);
}

function copyTree(source, destination, omitSound) {
  const stat = fs.statSync(source);
  if (!stat.isDirectory()) {
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(source, destination);
    return;
  }
  fs.mkdirSync(destination, { recursive: true });
  for (const name of fs.readdirSync(source)) {
    if (omitSound && name === 'sound') continue;
    copyTree(path.join(source, name), path.join(destination, name), false);
  }
}

function findMedia(directory, found) {
  for (const name of fs.readdirSync(directory)) {
    const file = path.join(directory, name);
    const stat = fs.statSync(file);
    if (stat.isDirectory()) findMedia(file, found);
    else if (/\.(mp3|wav|ogg|m4a|aac|flac|mp4|webm|mov)$/i.test(name)) {
      found.push(path.relative(output, file));
    }
  }
}

try {
  removeTree(output);
  fs.mkdirSync(output, { recursive: true });
  for (const entry of staticRoots) {
    const source = path.join(root, entry);
    if (!fs.existsSync(source)) continue;
    copyTree(source, path.join(output, entry), entry === 'assets');
  }

  // Use the no-op implementation only in the VK hosting copy.
  fs.copyFileSync(
    path.join(root, 'js/audio/audio_stub.js'),
    path.join(output, 'js/audio/audio_engine.js'),
  );

  // The bundled VK Bridge references a source map that is not published;
  // drop the directive so DevTools does not log a 403 for it.
  const bridgeFile = path.join(output, 'vendor/vk-bridge.browser.min.js');
  if (fs.existsSync(bridgeFile)) {
    const bridgeSource = fs.readFileSync(bridgeFile, 'utf8')
      .replace(/\n\/\/# sourceMappingURL=browser\.min\.js\.map\s*$/, '\n');
    fs.writeFileSync(bridgeFile, bridgeSource);
  }

  const forbidden = [];
  findMedia(output, forbidden);
  if (forbidden.length) throw new Error(`VK build contains forbidden media: ${forbidden.join(', ')}`);

  fs.writeFileSync(
    path.join(output, 'VK-BUILD-NOTE.txt'),
    'VK test build. Audio files are excluded and audio calls are no-ops. Rebuild with: npm run build:vk\n',
  );
  console.log(`VK static build ready: ${path.relative(root, output)}`);
} catch (error) {
  removeTree(output);
  console.error(error.message || error);
  process.exitCode = 1;
}
