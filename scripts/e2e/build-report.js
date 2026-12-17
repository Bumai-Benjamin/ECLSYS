// Builds the E2E Word report from steps.json + screenshots.
// Usage: node build.js <runDir> <out.docx>
const fs = require('fs');
const path = require('path');
const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, Table, TableRow, TableCell,
  WidthType, ShadingType, BorderStyle, ImageRun, PageBreak, LevelFormat, Footer, PageNumber
} = require('docx');

const runDir = process.argv[2];
const out = process.argv[3];
const steps = JSON.parse(fs.readFileSync(path.join(runDir, 'steps.json'), 'utf8'));

// natural sort on step numbers like 1.2, 2.1.10, 3.x
const key = s => s.step.split('.').map(p => (isNaN(+p) ? 999 : +p));
steps.sort((a, b) => {
  const x = key(a), y = key(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? -1) - (y[i] ?? -1);
    if (d) return d;
  }
  return 0;
});

const FONT = 'Arial';
const W = 9360; // content width, US Letter with 1in margins
const COLORS = { PASS: '1E7B34', FAIL: 'B3261E', 'NOT RUN': '8A6D00' };
const AMBER = '8A6D00';
const FILLS = { PASS: 'E6F4EA', FAIL: 'FCE8E6', 'NOT RUN': 'FFF4D6' };
const border = { style: BorderStyle.SINGLE, size: 4, color: 'BFBFBF' };
const borders = { top: border, bottom: border, left: border, right: border };

const p = (text, opts = {}) => new Paragraph({ spacing: { after: 120 }, ...opts.para, children: [new TextRun({ text, font: FONT, size: 22, ...opts.run })] });
const runs = (parts, para = {}) => new Paragraph({ spacing: { after: 120 }, ...para, children: parts.map(([t, o]) => new TextRun({ text: t, font: FONT, size: 22, ...(o || {}) })) });
const bullet = (text) => new Paragraph({ numbering: { reference: 'bullets', level: 0 }, spacing: { after: 60 }, children: [new TextRun({ text, font: FONT, size: 22 })] });
const num = (text) => new Paragraph({ numbering: { reference: 'steps', level: 0 }, spacing: { after: 80 }, children: [new TextRun({ text, font: FONT, size: 22 })] });

function cell(text, width, opts = {}) {
  return new TableCell({
    borders, width: { size: width, type: WidthType.DXA },
    shading: opts.fill ? { fill: opts.fill, type: ShadingType.CLEAR, color: 'auto' } : undefined,
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    children: [new Paragraph({ children: [new TextRun({ text: String(text), font: FONT, size: opts.size || 20, bold: !!opts.bold, color: opts.color })] })]
  });
}

function table(widths, header, rows) {
  return new Table({
    width: { size: widths.reduce((a, b) => a + b, 0), type: WidthType.DXA },
    columnWidths: widths,
    rows: [
      new TableRow({ tableHeader: true, children: header.map((h, i) => cell(h, widths[i], { bold: true, fill: 'E8EAED' })) }),
      ...rows.map(r => new TableRow({ children: r.map((c, i) => (typeof c === 'object' ? cell(c.text, widths[i], c) : cell(c, widths[i]))) }))
    ]
  });
}

function pngSize(file) {
  const b = fs.readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), data: b };
}

const resultCell = r => ({ text: r, bold: true, color: COLORS[r], fill: FILLS[r] });
const count = r => steps.filter(s => s.result === r).length;
const total = steps.length;
const pass = count('PASS'), fail = count('FAIL'), notRun = count('NOT RUN');

const children = [];

// ---------- Title page ----------
children.push(
  new Paragraph({ spacing: { before: 2400, after: 240 }, alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'ECN E-Vote (NamVoting)', font: FONT, size: 28, color: '555555' })] }),
  new Paragraph({ heading: HeadingLevel.TITLE, alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'End-to-End Test Report', font: FONT })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 600 }, children: [new TextRun({ text: 'Run 2: anonymous voting build (Semaphore)', font: FONT, size: 26 })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 120 }, children: [new TextRun({ text: 'Date: 6 December 2026', font: FONT, size: 22 })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 120 }, children: [new TextRun({ text: 'Application: http://localhost:3000 (lite-server + Express)', font: FONT, size: 22 })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 120 }, children: [new TextRun({ text: 'Blockchain: Ganache UI, 127.0.0.1:7545, chain ID 1337', font: FONT, size: 22 })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 120 }, children: [new TextRun({ text: 'Tester: Claude (automated, Claude in Chrome)', font: FONT, size: 22 })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 600 }, children: [
    new TextRun({ text: 'Overall result: ', font: FONT, size: 28, bold: true }),
    new TextRun({ text: 'PASS WITH OPEN DEFECTS', font: FONT, size: 28, bold: true, color: AMBER })
  ] }),
  new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `${pass} passed, ${fail} failed (2 fixed and retested, 4 open), ${notRun} not run`, font: FONT, size: 22 })] }),
  new Paragraph({ children: [new PageBreak()] })
);

// ---------- Summary ----------
children.push(
  new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: 'Test summary', font: FONT })] }),
  p('The full election ran end to end: admin sign-in, three voters registered with email codes and voting keys, three candidates added, voting opened, one anonymous vote per voter (Alice, Brian, Carol), voting closed, and the results and audit re-count checked. The final tally (1 / 1 / 1, 3 votes cast) matches the votes cast, and the audit re-count matches the contract totals.'),
  p('Negative tests passed: voting during Registration, a malformed proof, the old direct vote path, duplicate registration, reused wallet or ID number, a wrong email code, a voter changing the phase or adding a candidate, results before close, a wrong voting-key passphrase, a second vote with the same key, and a vote after close.'),
  p('MetaMask transactions (3 Add candidate, Open voting, Close voting) were approved by the user; the tester filled the forms. Each one lowered the admin balance by its gas, recorded in balances.log and in MetaMask screenshots: 71.242492 > 71.239185 > 71.236219 > 71.233253 > 71.232302 (open) > 71.231693 ETH (close). Votes cost the admin nothing: the server relayer paid about 0.0063 ETH per vote (10 > 9.98099224 ETH).'),
  table([1800, 1800, 1800, 1800, 2160], ['Total steps', 'Passed', 'Failed', 'Not run', 'Overall'], [[
    String(total), { text: String(pass), color: COLORS.PASS, bold: true }, { text: String(fail), color: COLORS.FAIL, bold: true },
    { text: String(notRun), color: COLORS['NOT RUN'], bold: true }, { text: 'PASS WITH OPEN DEFECTS', bold: true, color: AMBER }
  ]]),
  new Paragraph({ spacing: { after: 200 }, children: [] }),
  new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: 'Defects', font: FONT })] }),
  runs([['D-1 (FAIL 2.1.6, fixed, retest 2.1.7 PASS): ', { bold: true }], ['The voting key could not be created ("The voting key code did not load"). The dev server had been running since before server.js gained \'wasm-unsafe-eval\' in its Content-Security-Policy, so WebAssembly was blocked. Restarting the dev server fixed it. Action: restart the server after changing server.js.']]),
  runs([['D-2 (FAIL 3.1.7, fixed, retest 3.1.8 and 3.1.9 PASS): ', { bold: true }], ['Nobody could vote: every vote was refused with "The election changed. Reload the page." src/js/app.js stored the election ID with String() on a BigNumber.js value, which gives exponent notation (1.16e+47) instead of the 48-digit integer that /api/group returns, so the equality check always failed. The tester changed line 88 to .toString(10) during the run. Action: keep this fix and add a test for large election IDs.']]),
  runs([['D-3 (FAIL 3.2.3, open): ', { bold: true }], ['On a shared browser the next voter sees the previous voter\'s receipt and "Vote: Done" and cannot vote. The receipt is stored per election in localStorage (namvoting.receipt.<electionId>), not per voter, and logout clears neither it nor the saved voting key. It also shows the previous voter\'s receipt (and highlights "Your vote" on the audit page, step 5.2) to whoever signs in next.']]),
  runs([['D-4 (FAIL 3.2.7, open): ', { bold: true }], ['The "Check your vote" dialog stays open over the receipt after a successful vote, with Cast vote still clickable. It also stays open after an error, a copy of it is visible at the bottom of the page before it is opened, and the passphrase field paints over it.']]),
  runs([['D-5 (FAIL 3.4.1, open): ', { bold: true }], ['The audit page shows a per-candidate re-count (1 / 1 / 1) while voting is open, directly above the text "Totals are hidden until voting ends". Partial results are visible before close, while the Results page correctly hides them (step 4.2.1).']]),
  runs([['D-6 (FAIL 3.4.2, open): ', { bold: true }], ['The Information page is out of date: it says the wallet is what you vote with, that you confirm the vote in MetaMask, and that anonymous voting is planned for a later version.']]),
  new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: 'Observations', font: FONT })] }),
  runs([['O-1: ', { bold: true }], ['After the contract was redeployed, 9 accounts are still marked registered in MySQL but are missing on the new chain (step 2.4). They cannot re-register, so they cannot vote. This includes 0x9176...7f20, the admin wallet, which is recorded as a voter.']]),
  runs([['O-2: ', { bold: true }], ['A registered voter still sees the registration form (step 4.3.1). Submitting it is correctly refused.']]),
  runs([['O-3: ', { bold: true }], ['The dev server also listens on the LAN address (192.168.178.100:3000).']]),
  runs([['O-4: ', { bold: true }], ['Wallet addresses were typed into the registration form because MetaMask account switching could not be automated. The voting page then shows "This MetaMask account isn\'t the wallet you registered"; this does not block anonymous voting, but the warning is now misleading.']]),
  runs([['O-5: ', { bold: true }], ['One browser holds one voting key. To act as three voters, the tester loaded voter 1\'s locked key into the browser and used the backup-file upload for voters 2 and 3, as each voter would on their own device. Making a proof takes about 30 to 50 seconds with no progress on the dialog itself. Candidate names on the ballot are low-contrast grey. Results say "1 votes each".']]),
  new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: 'Fixes made after the run', font: FONT })] }),
  p('The step results below are what the run found. After the run the open defects were fixed and checked as follows (the election was already closed, so no new votes were cast):'),
  runs([['D-3: ', { bold: true }], ['the voting key and receipts saved in a browser are now stored per signed-in account, under a SHA-256 tag of the account\'s registered wallet (src/js/vote-store.js, used by app.js, key-setup.js and audit-receipt.js). Checked in the browser: voter 1 still sees their receipt and "Your vote" on block 457; voter 2 in the same browser sees neither. Keys saved before this change (no account) are ignored, so those voters use their backup file.']]),
  runs([['D-4: ', { bold: true }], ['root cause was Bootstrap reboot setting dialog { display: block }, which kept closed dialogs on the page. app.css now hides dialog:not([open]); the closed dialog measures display: none in the browser. This also fixes the admin phase dialog.']]),
  runs([['D-5: ', { bold: true }], ['while voting is open the audit page no longer shows the re-count table or which candidate each vote was for (events read "Vote cast" and keep only the nullifier). Covered by two new tests in int04-audit; it could not be checked live because the election is closed.']]),
  runs([['D-6: ', { bold: true }], ['the Information page now describes the voting key, the passphrase and backup file, relayed votes with no MetaMask step, and anonymous voting. Checked in the browser.']]),
  p('API tests after the fixes (each file in its own process): 32 of 35 files pass, including every file touched and the new tests. sec11-headers (expects the CSP from before \'wasm-unsafe-eval\' was added), sec10-limits (timeouts) and anon-vote-api (supertest setup error) fail; all three files and the code they test predate these fixes. Results are in api-tests-after-fixes.txt.', { run: { size: 20, color: '555555' } }),
  new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: 'All steps', font: FONT })] }),
  table([900, 3300, 2400, 1560, 1200], ['Step', 'Description', 'Actor', 'Time', 'Result'],
    steps.map(s => [s.step, s.desc.charAt(0).toUpperCase() + s.desc.slice(1), s.actor, s.time ? s.time.slice(11) : '', resultCell(s.result)])),
  new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: 'Test data', font: FONT })] }),
  table([2400, 1600, 2600, 2760], ['Account', 'Role', 'ID number', 'Wallet (Ganache #)'], [
    ['admin@gmail.com', 'Admin', '84011010111', 'MetaMask Account 1 (0x9176...7f20, #0)'],
    ['testvoter01@example.test', 'Voter 1 (Alice)', '90000001001', '0x5646...9878 (#3)'],
    ['testvoter02@example.test', 'Voter 2 (Brian)', '90000001002', '0xAc3D...64d8 (#4)'],
    ['testvoter03@example.test', 'Voter 3 (Carol)', '90000001003', '0x576b...8b61 (#8)']
  ]),
  p('Passwords and voting-key passphrases are test values kept in evidence/e2e-run-2026-12-06/test-credentials.txt (git-ignored) and are not reproduced in this report. Email codes were recovered offline from their stored HMAC using OTP_PEPPER (scripts/e2e/latest-otp.js). Chain state and balances were read over RPC (scripts/e2e/balances.js, balances.log) because the Ganache window could not be brought to the front.', { run: { size: 20, color: '555555' } }),
  new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: 'Left for the user', font: FONT })] }),
  num('Ganache app screenshots (accounts, blocks 452 to 460, transactions): take them in the Ganache window and add them to this report if needed.'),
  num('Review the fixes for D-2 to D-6 (src/js/app.js, src/js/vote-store.js, key-setup.js, audit-receipt.js, css/app.css, routes/audit.js, views/audit.ejs, userInfo.html) and run a fresh election to see D-5 live.'),
  num('Close the extra Ganache windows opened during the run, keeping the original one.'),
  new Paragraph({ children: [new PageBreak()] })
);

// ---------- One section per step ----------
children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: 'Step details', font: FONT })] }));
steps.forEach((s, i) => {
  const title = s.desc.charAt(0).toUpperCase() + s.desc.slice(1);
  children.push(
    new Paragraph({ heading: HeadingLevel.HEADING_2, pageBreakBefore: i > 0 && !!s.screenshot, children: [new TextRun({ text: `Step ${s.step}: ${title}`, font: FONT })] }),
    table([1800, 7560], ['Field', 'Value'], [
      ['Actor', s.actor], ['Action', s.action], ['Expected', s.expected], ['Actual', s.actual],
      ['Time', s.time || ''], ['Result', resultCell(s.result)],
      ['Screenshot', s.screenshot ? s.screenshot : 'None (non-visual check; evidence in Actual)']
    ])
  );
  if (s.screenshot) {
    const img = pngSize(path.join(runDir, s.screenshot));
    const wPx = 620, hPx = Math.round(img.h * wPx / img.w);
    children.push(new Paragraph({ spacing: { before: 160, after: 120 }, alignment: AlignmentType.CENTER, children: [
      new ImageRun({ type: 'png', data: img.data, transformation: { width: wPx, height: hPx } })
    ] }));
  } else {
    children.push(new Paragraph({ spacing: { after: 200 }, children: [] }));
  }
});

const doc = new Document({
  creator: 'Claude (automated QA)',
  title: 'ECN E-Vote End-to-End Test Report',
  styles: {
    default: { document: { run: { font: FONT, size: 22 } } },
    paragraphStyles: [
      { id: 'Title', name: 'Title', basedOn: 'Normal', run: { font: FONT, size: 52, bold: true }, paragraph: { spacing: { before: 0, after: 240 }, keepNext: true } },
      { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 32, bold: true, color: '7A1E1E' }, paragraph: { spacing: { before: 240, after: 160 }, keepNext: true, outlineLevel: 0 } },
      { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 26, bold: true }, paragraph: { spacing: { before: 240, after: 120 }, keepNext: true, outlineLevel: 1 } }
    ]
  },
  numbering: { config: [
    { reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] },
    { reference: 'steps', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] }
  ] },
  sections: [{
    properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 } } },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [
      new TextRun({ text: 'ECN E-Vote E2E Test Report, run 2  |  Page ', font: FONT, size: 18, color: '777777' }),
      new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 18, color: '777777' })
    ] })] }) },
    children
  }]
});

Packer.toBuffer(doc).then(buf => { fs.writeFileSync(out, buf); console.log('wrote', out, buf.length, 'bytes,', total, 'steps'); });
