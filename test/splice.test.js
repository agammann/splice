const {test,after}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), os=require('node:os'), path=require('node:path'); const {run}=require('../splice');
const rt=v=>({OTIO_SCHEMA:'RationalTime.1',value:v,rate:24}); const clip=(id,start,duration,effects=[])=>({OTIO_SCHEMA:'Clip.2',media_reference:{OTIO_SCHEMA:'ExternalReference.1',target_url:id},source_range:{start_time:rt(start),duration:rt(duration)},effects}); const tl=children=>({OTIO_SCHEMA:'Timeline.1',tracks:{children:[{kind:'Video',children}]}});
function setup(a, b, notes) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'splice-'));
  after(() => fs.rmSync(d, {recursive: true, force: true}));
  const write = (name, x) => {
    const p = path.join(d, name);
    fs.writeFileSync(p, typeof x === 'string' ? x : JSON.stringify(x));
    return p;
  };
  return [write('old', tl(a)), write('new', tl(b)), write('notes', notes), path.join(d, 'out')];
}
test('moves, splits, duplicates and deletions preserve provenance',()=>{let args=setup([clip('a',0,48),clip('b',0,24),clip('c',0,24)],[clip('b',0,24),clip('a',24,24),clip('a',0,24),clip('a',0,24)],'id,seconds,text\nmove,0.5,hello\nsplit,1.5,there\ndelete,3.5,gone\n');let r=run(...args);assert.equal(r[1][3],'ambiguous');assert.equal(r[2][3],'mapped');assert.equal(r[2][6],'3/2');assert.equal(r[3][3],'deleted_or_unresolved');assert.equal(r[1][4],'a')});
test('retimes rejected',()=>{assert.throws(()=>run(...setup([clip('a',0,24,[{OTIO_SCHEMA:'LinearTimeWarp.1'}])],[],'id,seconds,text\n')),/retimes/)});
test('OTIO times must remain numeric',()=>{let args=setup([clip('a',0,24)],[clip('a',0,24)],'id,seconds,text\nx,0.5,note\n');let old=JSON.parse(fs.readFileSync(args[0],'utf8'));old.tracks.children[0].children[0].source_range.start_time.value='0';fs.writeFileSync(args[0],JSON.stringify(old));assert.throws(()=>run(...args),/invalid time/)});
test('boundaries and quoted text',()=>{let r=run(...setup([clip('a',0,24),clip('b',0,24)],[clip('b',0,24),clip('a',0,24)],'id,seconds,text\nx,1,"hello, world"\ny,2,end\n'));assert.equal(r[1][4],'b');assert.equal(r[1][6],'0/1');assert.equal(r[1][2],'hello, world');assert.equal(r[2][3],'old_gap_or_outside')});
test('decimal note just before a cut stays with the preceding clip',()=>{let r=run(...setup([clip('a',0,24),clip('b',0,24)],[clip('a',0,24),clip('b',0,24)],'id,seconds,text\nx,0.99999999999999999,before cut\n'));assert.equal(r[1][3],'mapped');assert.equal(r[1][4],'a');assert.equal(r[1][6],'99999999999999999/100000000000000000')});

test('track and stack trims rejected in either cut before mapping boundary notes',()=>{for(const side of [0,1])for(const level of ['track','stack']){let args=setup([clip('a',0,48)],[clip('a',0,48)],'id,seconds,text\nx,0.5,inside trimmed range\ny,1.5,outside trimmed range\n');let t=JSON.parse(fs.readFileSync(args[side],'utf8'));let trim={OTIO_SCHEMA:'TimeRange.1',start_time:rt(24),duration:rt(24)};if(level==='track')t.tracks.children[0].source_range=trim;else t.tracks.source_range=trim;fs.writeFileSync(args[side],JSON.stringify(t));assert.throws(()=>run(...args),/track and stack trims unsupported/);assert.equal(fs.existsSync(args[3]),false)}});
test('explicit null composition ranges remain supported with exact half-open boundaries',()=>{let args=setup([clip('a',0,24),clip('b',0,24)],[clip('a',0,24),clip('b',0,24)],'id,seconds,text\na,0.5,inside\nb,1,cut\nc,2,end\n');for(let i of [0,1]){let t=JSON.parse(fs.readFileSync(args[i],'utf8'));t.tracks.source_range=null;t.tracks.children[0].source_range=null;fs.writeFileSync(args[i],JSON.stringify(t))}let r=run(...args);assert.equal(r[1][4],'a');assert.equal(r[2][4],'b');assert.equal(r[3][3],'old_gap_or_outside')});

test('padded note seconds stay exact at a cut', () => {
  const cut = [clip('a', 0, 24), clip('b', 0, 24)];
  const rows = run(...setup(cut, cut, 'id,seconds,text\nx,00.99999999999999999,before\ny,001,at cut\n'));
  assert.equal(rows[1][6], '99999999999999999/100000000000000000');
  assert.deepEqual(rows[2].slice(4, 7), ['b', '0/1', '1/1']);
});

test('note seconds still require unsigned decimal syntax', () => {
  const cut = [clip('a', 0, 24)];
  for (const seconds of ['', '-0', '-00.5', '+1', '1e2', '00E-1', '.5', '00.', ' 1', '1 ', '0x10', 'NaN']) {
    const args = setup(cut, cut, `id,seconds,text\nx,${seconds},note\n`);
    assert.throws(() => run(...args), /invalid note seconds/, seconds);
  }
});

test('small decimal OTIO times retain exact source seconds', () => {
  const cut = [clip('a', 0.0000001, 24)];
  const rows = run(...setup(cut, cut, 'id,seconds,text\nx,0,first\n'));
  assert.deepEqual(rows[1].slice(5,7), ['1/240000000', '0/1']);
});

test('disabled Clip.1 ranges keep their duration in both cuts without matching', () => {
  const on = {...clip('a', 0, 24), OTIO_SCHEMA: 'Clip.1', enabled: true};
  const off = {...on, enabled: false};
  const rows = run(...setup([off, on], [off, off, on], 'id,seconds,text\nx,0.5,hidden\ny,1,boundary\n'));
  assert.deepEqual(rows[1].slice(3), ['old_gap_or_outside', '', '', '', '']);
  assert.deepEqual(rows[2].slice(3), ['mapped', 'a', '0/1', '2/1', '2/1']);
});

test('disabled tracks and stacks are rejected in either cut', () => {
  const cut = [clip('a', 0, 24)];
  for (const side of [0, 1]) {
    for (const level of ['track', 'stack']) {
      const args = setup(cut, cut, 'id,seconds,text\nx,0.5,note\n');
      const timeline = JSON.parse(fs.readFileSync(args[side], 'utf8'));
      const stack = timeline.tracks;
      const target = level === 'track' ? stack.children[0] : stack;
      target.enabled = false;
      fs.writeFileSync(args[side], JSON.stringify(timeline));
      assert.throws(() => run(...args), /disabled.*(track|stack)/);
      assert.equal(fs.existsSync(args[3]), false);
    }
  }
});

test('uses the active OTIO media reference and supports legacy references', () => {
  const modern = clip('unused-edit-name', 0, 24);
  modern.media_references = {
    preview: {OTIO_SCHEMA:'ExternalReference.1', target_url:'preview.mov'},
    master: {OTIO_SCHEMA:'ExternalReference.1', target_url:'camera.mov'},
  };
  modern.active_media_reference_key = 'master';
  delete modern.media_reference;
  const rows = run(...setup([modern], [clip('camera.mov',0,24)], 'id,seconds,text\na,0.5,Check cut\n'));
  assert.deepEqual(rows[1].slice(3,7), ['mapped','camera.mov','1/2','1/2']);
});

test('rejects a missing active reference without falling back to a legacy value', () => {
  const modern = clip('camera.mov', 0, 24);
  modern.media_references = {master: modern.media_reference};
  modern.active_media_reference_key = 'inactive';
  const args = setup([modern], [clip('camera.mov',0,24)], 'id,seconds,text\na,0.5,Check cut\n');
  assert.throws(() => run(...args), /active media reference/);
  assert.equal(fs.existsSync(args[3]), false);
});

test('rejects a non-string external source identity', () => {
  const args = setup([clip(23,0,24)], [clip(23,0,24)], 'id,seconds,text\na,0.5,Check cut\n');
  assert.throws(() => run(...args), /target_url must be a nonempty string/);
  assert.equal(fs.existsSync(args[3]), false);
});

test('accepts a leading UTF-8 BOM on timelines and notes', () => {
  const args = setup([clip('a',0,24)], [clip('a',0,24)], 'id,seconds,text\r\na,0.5,Check cut\r\n');
  for (const input of args.slice(0,3)) fs.writeFileSync(input, '\uFEFF' + fs.readFileSync(input,'utf8'));
  const rows = run(...args);
  assert.equal(rows[1][3], 'mapped');
  assert.equal(rows[1][6], '1/2');
});

test('summary skips unchanged and unresolved notes before the first move', () => {
  const {build, summary} = require('../splice');
  const [header, moved, same, missing] = build('examples/old.otio', 'examples/new.otio', 'examples/notes.csv');
  assert.equal(summary([header, same, missing]), '1 mapped, 1 unresolved');
  assert.equal(summary([header, same, missing, moved]), '2 mapped, 1 unresolved\nNote "n1" moved from 0.5 s to 2.5 s');
});

test('rejects a single quoted cell in place of the three-column header', () => {
  const args = setup([clip('a',0,24)], [clip('a',0,24)], '"id,seconds,text"\na,0.5,Check cut\n');
  assert.throws(() => run(...args), /CSV header/);
  assert.equal(fs.existsSync(args[3]), false);
});

