const {test,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const root = path.resolve(__dirname, '..');
const inputs = ['old.otio', 'new.otio', 'notes.csv'];
function fixture() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'splice-safety-'));
  after(() => fs.rmSync(d, {recursive: true, force: true}));
  for (const f of inputs) fs.copyFileSync(path.join(root, 'examples', f), path.join(d, f));
  return d;
}
function cli(d,script,args){return spawnSync(process.execPath,[path.join(root,script),...args],{cwd:d,encoding:'utf8'})}
test('receipt cannot overwrite any input or existing output',()=>{for(let name of [...inputs,'existing']){let d=fixture();if(name==='existing')fs.writeFileSync(path.join(d,name),'original');let before=fs.readFileSync(path.join(d,name));let r=cli(d,'splice.js',[...inputs,name]);assert.notEqual(r.status,0);assert.deepEqual(fs.readFileSync(path.join(d,name)),before)}});
test('EDL output cannot collide with inputs, receipt, or existing file',()=>{for(let target of [...inputs,'receipt.csv','existing']){let d=fixture();if(target==='existing')fs.writeFileSync(path.join(d,target),'original');let before=target==='receipt.csv'?null:fs.readFileSync(path.join(d,target));let r=cli(d,'edl.js',[...inputs,'receipt.csv',target==='receipt.csv'?'./receipt.csv':target,'24','0']);assert.notEqual(r.status,0);assert.equal(fs.existsSync(path.join(d,'receipt.csv')),false);if(before)assert.deepEqual(fs.readFileSync(path.join(d,target)),before)}});
test('invalid EDL fails before either output is created',()=>{let d=fixture();fs.writeFileSync(path.join(d,'notes.csv'),'id,seconds,text\na,0.01,off frame\n');let r=cli(d,'edl.js',[...inputs,'receipt.csv','markers.edl','24','0']);assert.notEqual(r.status,0);assert.match(r.stderr,/frame aligned/);assert.equal(fs.existsSync(path.join(d,'receipt.csv')),false);assert.equal(fs.existsSync(path.join(d,'markers.edl')),false)});
test('existing EDL causes reserved receipt rollback',()=>{let d=fixture();fs.writeFileSync(path.join(d,'markers.edl'),'untouched');let r=cli(d,'edl.js',[...inputs,'receipt.csv','markers.edl','24','0']);assert.notEqual(r.status,0);assert.equal(fs.readFileSync(path.join(d,'markers.edl'),'utf8'),'untouched');assert.equal(fs.existsSync(path.join(d,'receipt.csv')),false)});

test('both saves count only note rows and report success once', () => {
  for (const script of ['splice.js', 'edl.js']) {
    const d = fixture();
    const args = [...inputs, 'receipt.csv'];
    if (script === 'edl.js') args.push('markers.edl', '24', '86400');
    const saved = cli(d, script, args);
    assert.equal(saved.status, 0);
    assert.match(saved.stderr, /Note "n3": No matching source range.*deleted_or_unresolved/);
    assert.doesNotMatch(saved.stderr, /"n1"|"n2"/);
    assert.match(saved.stdout, /receipt.csv.*2 mapped, 1 unresolved/);
    assert.equal(cli(d, script, args).stdout, '');
  }
});

test('both CLIs preserve padded seconds and export the same example markers', () => {
  const d = fixture();
  const example = name => fs.readFileSync(path.join(root, 'examples', name), 'utf8');
  fs.writeFileSync(path.join(d, 'notes.csv'), example('notes.csv').replace('0.5', '00.5'));
  const expected = example('example.receipt.csv').replace('"0.5"', '"00.5"');
  for (const script of ['splice.js', 'edl.js']) {
    const args = [...inputs, script + '.csv'];
    if (script === 'edl.js') args.push('markers.edl', '24', '86400');
    const result = cli(d, script, args);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(path.join(d, script + '.csv'), 'utf8'), expected);
  }
  assert.equal(fs.readFileSync(path.join(d, 'markers.edl'), 'utf8'), example('markers.edl'));
});

test('a disabled revised clip leaves its note unresolved and out of the EDL', () => {
  const d = fixture();
  const file = path.join(d, 'new.otio');
  const cut = JSON.parse(fs.readFileSync(file, 'utf8'));
  cut.tracks.children[0].children.at(-1).enabled = false;
  fs.writeFileSync(file, JSON.stringify(cut));
  const result = cli(d, 'edl.js', [...inputs, 'receipt.csv', 'markers.edl', '24', '86400']);
  assert.equal(result.status, 0, result.stderr);
  const receipt = fs.readFileSync(path.join(d, 'receipt.csv'), 'utf8');
  assert.match(receipt, /"n1".*"deleted_or_unresolved","shot-a\.mov","1\/2","",""/);
  const edl = fs.readFileSync(path.join(d, 'markers.edl'), 'utf8');
  assert.doesNotMatch(edl, /n1:/);
  assert.deepEqual(require('../edl').parseEdl(edl, 24), [86436]);
});

test('blank START_FRAME fails before either output is created', () => {
  for (const start of ['', ' \t ']) {
    const d = fixture();
    const result = cli(d, 'edl.js', [...inputs, 'receipt.csv', 'markers.edl', '24', start]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /START_FRAME/);
    assert.equal(fs.existsSync(path.join(d, 'receipt.csv')), false);
    assert.equal(fs.existsSync(path.join(d, 'markers.edl')), false);
  }
});

test('both CLIs list ambiguous times and keep exact receipt candidates', () => {
  for (const script of ['splice.js', 'edl.js']) {
    const d = fixture();
    const file = path.join(d, 'new.otio');
    const cut = JSON.parse(fs.readFileSync(file, 'utf8'));
    const clips = cut.tracks.children[0].children;
    clips.push(clips[2]);
    fs.writeFileSync(file, JSON.stringify(cut));
    const args = [...inputs, 'receipt.csv'];
    if (script === 'edl.js') args.push('markers.edl', '24', '86400');
    const saved = cli(d, script, args);
    assert.equal(saved.status, 0);
    assert.match(saved.stderr, /Note "n1": .*ambiguous.*2\.5 s, 3\.5 s/);
    assert.match(fs.readFileSync(path.join(d, 'receipt.csv'), 'utf8'), /"ambiguous".*"","5\/2;7\/2"/);
  }
});

test('malformed CSV quotes stop both exports before creating files', () => {
  for (const row of ['n,"0".5,example', 'n,0.5,exam"ple', 'n,0.5,"note"extra', 'n,0.5,"open']) {
    const d = fixture();
    const notes = path.join(d, 'notes.csv');
    const original = 'id,seconds,text\nok,1.5,Trim pause\n' + row;
    fs.writeFileSync(notes, original);
    for (const script of ['splice.js', 'edl.js']) {
      const args = [...inputs, 'receipt.csv'];
      if (script === 'edl.js') args.push('markers.edl', '24', '86400');
      const result = cli(d, script, args);
      assert.equal(result.status, 1, row);
      assert.match(result.stderr, /CSV/);
      assert.equal(result.stdout, '');
      assert.equal(fs.existsSync(path.join(d, 'receipt.csv')), false);
      assert.equal(fs.existsSync(path.join(d, 'markers.edl')), false);
      assert.equal(fs.readFileSync(notes, 'utf8'), original);
    }
  }
});

test('quoted notes retain trailing CR, escaped quotes and embedded line breaks', () => {
  const d = fixture();
  const notes = path.join(d, 'notes.csv');
  const original = 'id,seconds,text\r\nn,"0.5","example\r"\nm,1.5,"Check, ""here""\r\nagain"\r\nlast,0,""';
  fs.writeFileSync(notes, original);
  const rows = require('../splice').run(...inputs.map(name => path.join(d, name)), path.join(d, 'out.csv'));
  assert.deepEqual(rows[1].slice(0, 4), ['n', '0.5', 'example\r', 'mapped']);
  assert.equal(rows[2][2], 'Check, "here"\r\nagain');
  assert.equal(rows[3][2], '');
  assert.ok(fs.readFileSync(path.join(d, 'out.csv'), 'utf8').includes('"example\r"'));
  assert.equal(fs.readFileSync(notes, 'utf8'), original);
});

test('a trailing CR inside a quoted note prevents printable ASCII marker export', () => {
  const d = fixture();
  fs.writeFileSync(path.join(d, 'notes.csv'), 'id,seconds,text\nn,0.5,"example\r"\n');
  const result = cli(d, 'edl.js', [...inputs, 'receipt.csv', 'markers.edl', '24', '86400']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /printable ASCII/);
  assert.equal(fs.existsSync(path.join(d, 'receipt.csv')), false);
  assert.equal(fs.existsSync(path.join(d, 'markers.edl')), false);
});
