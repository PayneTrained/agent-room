// Stands in for the Tailscale program. Its answers copy what the real one (1.106) printed.
const fs = require('fs'), path = require('path');
const F = process.env.FAKE, a = process.argv.slice(2), has = (f) => fs.existsSync(path.join(F, f)), cfg = path.join(F, 'ts-config');
const config = has('ts-config') ? JSON.parse(fs.readFileSync(cfg)) : {}, HOST = 'my-pc.tail-test.ts.net';
if (a[0] === 'status') console.log(JSON.stringify(has('ts-in') ? { BackendState: 'Running', Self: { DNSName: HOST + '.' } } : { BackendState: 'NeedsLogin', Self: { DNSName: '' } }));
else if (a[1] === 'status') console.log(JSON.stringify(config));
else if (a.at(-1) === 'off') fs.writeFileSync(cfg, '{}');
else {
  const port = /--https=(\d+)/.exec(a.join(' '))[1];
  const done = () => { fs.writeFileSync(cfg, JSON.stringify({ TCP: { [port]: { HTTPS: true } }, Web: { [`${HOST}:${port}`]: { Handlers: { '/': { Proxy: a.at(-1) } } } } })); process.exit(); };
  if (has('ts-ok')) done();
  console.log('\nServe is not enabled on your tailnet.\nTo enable, visit:\n\n         https://login.tailscale.com/f/serve?node=test\n');
  setInterval(() => has('ts-ok') && done(), 100);
}
