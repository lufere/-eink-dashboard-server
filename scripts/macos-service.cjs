const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

if (process.platform !== 'darwin') {
  throw new Error('This service installer requires macOS.');
}

const label = 'local.eink-dashboard-server';
const root = path.resolve(__dirname, '..');
const home = os.homedir();
const plistPath = path.join(home, 'Library', 'LaunchAgents', `${label}.plist`);
const logs = path.join(home, 'Library', 'Logs', 'eink-dashboard-server');
const domain = `gui/${process.getuid()}`;
const service = `${domain}/${label}`;

function launchctl(args, capture = false) {
  const result = spawnSync('/bin/launchctl', args, {
    stdio: capture ? 'pipe' : 'inherit',
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  return result;
}

function run(args) {
  const result = launchctl(args);
  if (result.status !== 0) process.exit(result.status || 1);
}

function isLoaded() {
  return launchctl(['print', service], true).status === 0;
}

function escapeXml(value) {
  return value.replace(/[<>&"']/g, (character) => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;',
  })[character]);
}

function plist() {
  const string = (value) => `<string>${escapeXml(value)}</string>`;
  const searchPath = [path.dirname(process.execPath), '/opt/homebrew/bin',
    '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${string(label)}
  <key>ProgramArguments</key>
  <array>
    ${string(process.execPath)}
    ${string('-r')}
    ${string(require.resolve('ts-node/register'))}
    ${string(path.join(root, 'src', 'app.ts'))}
  </array>
  <key>WorkingDirectory</key>${string(root)}
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key>${string(home)}
    <key>PATH</key>${string(searchPath)}
    <key>NODE_ENV</key><string>production</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key>${string(path.join(logs, 'stdout.log'))}
  <key>StandardErrorPath</key>${string(path.join(logs, 'stderr.log'))}
</dict>
</plist>
`;
}

switch (process.argv[2]) {
  case 'plist':
    process.stdout.write(plist());
    break;
  case 'install': {
    const configuration = plist();
    fs.mkdirSync(path.dirname(plistPath), { recursive: true });
    fs.mkdirSync(logs, { recursive: true });
    if (isLoaded()) run(['bootout', service]);
    fs.writeFileSync(plistPath, configuration, { mode: 0o644 });
    run(['enable', service]);
    run(['bootstrap', domain, plistPath]);
    console.log(`Installed ${plistPath}\nLogs: ${logs}`);
    break;
  }
  case 'status':
    run(['print', service]);
    break;
  case 'restart':
    run(['kickstart', '-k', service]);
    break;
  case 'uninstall':
    if (isLoaded()) run(['bootout', service]);
    fs.rmSync(plistPath, { force: true });
    console.log('Automatic startup disabled; service stopped. Logs retained.');
    break;
  default:
    console.error('Usage: node scripts/macos-service.cjs install|status|restart|uninstall|plist');
    process.exitCode = 1;
}
