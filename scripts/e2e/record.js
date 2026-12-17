// E2E evidence logger. Copies a screenshot to the run folder as PNG and appends
// the step to steps.json.
// Usage: node scripts/e2e/record.js <srcImage|-> '<json step>'
// step: {step, desc, actor, action, expected, actual, result}
var fs = require('fs'), path = require('path'), cp = require('child_process');
var RUN = path.join(__dirname, '../../evidence', process.env.E2E_RUN || 'e2e-run-2026-12-06');
var src = process.argv[2], s = JSON.parse(process.argv[3]);
s.time = new Date().toISOString().replace('T', ' ').slice(0, 19);
if (src && src !== '-') {
  var name = s.step + '_' + s.desc.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '.png';
  var out = path.join(RUN, 'screenshots', name);
  cp.execFileSync('powershell', ['-NoProfile', '-Command',
    "Add-Type -AssemblyName System.Drawing; $i=[System.Drawing.Image]::FromFile('" + src + "'); $i.Save('" + out + "',[System.Drawing.Imaging.ImageFormat]::Png); $i.Dispose()"]);
  s.screenshot = 'screenshots/' + name;
}
var f = path.join(RUN, 'steps.json');
var all = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : [];
all = all.filter(function (x) { return x.step !== s.step; });
all.push(s);
fs.writeFileSync(f, JSON.stringify(all, null, 2));
console.log('recorded', s.step, s.screenshot || '', s.result);
