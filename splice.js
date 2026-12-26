const fs = require('node:fs');

function rat(n, d = 1n) {
  n = BigInt(n);
  d = BigInt(d);
  if (d <= 0n) throw Error('invalid denominator');

  let a = n < 0n ? -n : n;
  let b = d;
  while (b) {
    const remainder = a % b;
    a = b;
    b = remainder;
  }
  return [n / a, d / a];
}

function parseDecimal(s) {
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw Error('unsupported numeric time');
  const [whole, fraction = ''] = s.split('.');
  return rat(BigInt(whole + fraction), 10n ** BigInt(fraction.length));
}

function parse(x) {
  if (!Number.isFinite(x)) throw Error('invalid time');
  const [mantissa, exponent] = String(x).split('e');
  const value = parseDecimal(mantissa);
  if (exponent === undefined) return value;
  const [n, d] = value;
  const shift = BigInt(exponent);
  return shift < 0n ? rat(n, d * 10n ** (-shift)) : rat(n * 10n ** shift, d);
}

function add(a, b) {
  return rat(a[0] * b[1] + b[0] * a[1], a[1] * b[1]);
}

function sub(a, b) {
  return rat(a[0] * b[1] - b[0] * a[1], a[1] * b[1]);
}

function div(a, b) {
  return rat(a[0] * b[1], a[1] * b[0]);
}

function cmp(a, b) {
  const difference = a[0] * b[1] - b[0] * a[1];
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

function fmt(a) {
  return `${a[0]}/${a[1]}`;
}

function time(t) {
  if (!t || t.OTIO_SCHEMA !== 'RationalTime.1' || !(t.rate > 0)) {
    throw Error('invalid RationalTime');
  }
  return div(parse(t.value), parse(t.rate));
}

function readText(path) {
  return fs.readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
}

function externalMediaUrl(item) {
  let reference = item.media_reference;
  if (Object.hasOwn(item, 'media_references') || Object.hasOwn(item, 'active_media_reference_key')) {
    const references = item.media_references;
    const activeKey = item.active_media_reference_key;
    if (!references || typeof references !== 'object' || Array.isArray(references) ||
        typeof activeKey !== 'string' || !activeKey || !Object.hasOwn(references, activeKey)) {
      throw Error('clip needs an active media reference in media_references');
    }
    reference = references[activeKey];
  }
  if (typeof reference?.OTIO_SCHEMA !== 'string' || !reference.OTIO_SCHEMA.startsWith('ExternalReference.') ||
      typeof reference.target_url !== 'string' || !reference.target_url) {
    throw Error('external media target_url must be a nonempty string');
  }
  return reference.target_url;
}

function timeline(path) {
  const root = JSON.parse(readText(path));
  if (!root.OTIO_SCHEMA?.startsWith('Timeline.')) throw Error('expected OTIO Timeline');
  const tracks = root.tracks?.children;
  if (!Array.isArray(tracks) || tracks.length !== 1 || tracks[0].kind !== 'Video') throw Error('only one video track is supported');
  const track = tracks[0];
  if (track.enabled === false || root.tracks.enabled === false) throw Error('disabled tracks and stacks unsupported');
  if (track.source_range != null || root.tracks.source_range != null) throw Error('track and stack trims unsupported');
  if (track.effects?.length || root.tracks.effects?.length) throw Error('track effects unsupported');
  let pos = rat(0);
  const clips = [];
  for (const item of track.children) {
    if (!/^(Clip|Gap)\./.test(item.OTIO_SCHEMA || '')) throw Error('unsupported timeline item');
    if (item.effects?.length) throw Error('effects and retimes unsupported');
    const range = item.source_range;
    if (!range) throw Error('explicit source_range required');
    const start = time(range.start_time), duration = time(range.duration);
    if (cmp(start, rat(0)) < 0 || cmp(duration, rat(0)) <= 0) throw Error('invalid source range');
    if (item.OTIO_SCHEMA.startsWith('Clip.')) {
      const id = externalMediaUrl(item);
      if (item.enabled !== false) clips.push({id, start, end: add(start, duration), pos});
    }
    pos = add(pos, duration);
  }
  return clips;
}

function csv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let state = 'unquoted';

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (state === 'quoted') {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        state = 'closed';
      } else {
        field += c;
      }
    } else if (c === ',' || c === '\n' || (c === '\r' && text[i + 1] === '\n')) {
      row.push(field);
      field = '';
      state = 'unquoted';
      if (c !== ',') {
        if (c === '\r') i++;
        rows.push(row);
        row = [];
      }
    } else if (state === 'closed') {
      throw Error('unexpected character after closing CSV quote');
    } else if (c === '"') {
      if (field) throw Error('unexpected quote in unquoted CSV field');
      state = 'quoted';
    } else {
      field += c;
    }
  }

  if (state === 'quoted') throw Error('unclosed CSV quote');
  if (field || row.length || state === 'closed') {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function quoteField(value) {
  let s = String(value);
  if (/^[\t\r\n]|^\s*[=+\-@]/u.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

function build(oldPath,newPath,notePath) {
  const old = timeline(oldPath), next = timeline(newPath), rows = csv(readText(notePath));
  const header = rows.shift();
  if (header?.length !== 3 || header.join(',') !== 'id,seconds,text') throw Error('CSV header must be id,seconds,text');
  const seen = new Set();
  const output = [['id','old_seconds','text','status','source_url','source_seconds','new_seconds','candidates']];
  for (const row of rows) {
    if (row.length !== 3 || !row[0] || seen.has(row[0])) throw Error('each note needs a unique id and 3 columns');
    seen.add(row[0]);
    if (!/^\d+(?:\.\d+)?$/.test(row[1])) throw Error('invalid note seconds');
    const t = parseDecimal(row[1]);
    const clip = old.find(item => {
      if (cmp(t, item.pos) < 0) return false;
      const duration = sub(item.end, item.start);
      return cmp(t, add(item.pos, duration)) < 0;
    });
    if (!clip) {
      output.push([...row,'old_gap_or_outside','','','','']);
      continue;
    }
    const sourceTime = add(clip.start, sub(t, clip.pos));
    const matches = next.filter(item => item.id === clip.id && cmp(sourceTime, item.start) >= 0 && cmp(sourceTime, item.end) < 0)
      .map(item => add(item.pos, sub(sourceTime, item.start)));
    const status = matches.length === 1 ? 'mapped' : matches.length ? 'ambiguous' : 'deleted_or_unresolved';
    output.push([...row,status,clip.id,fmt(sourceTime),matches.length === 1 ? fmt(matches[0]) : '',matches.map(fmt).join(';')]);
  }
  return output;
}

function receipt(rows) {
  return rows.map(row => row.map(quoteField).join(',')).join('\n') + '\n';
}

function run(oldPath,newPath,notePath,outPath){let rows=build(oldPath,newPath,notePath);require('./safe-output').writeNewFiles([[outPath,receipt(rows)]]);return rows}
function displaySeconds(seconds) {
  const [n, d] = seconds.split('/').map(Number);
  const decimal = String(n / d);
  return /^\d+(\.\d+)?$/.test(decimal) && fmt(parseDecimal(decimal)) === seconds ? decimal : seconds;
}
function summary(rows) {
  const notes = rows.slice(1);
  const mapped = notes.filter(row => row[3] === 'mapped').length;
  const counts = `${mapped} mapped, ${notes.length - mapped} unresolved`;
  const moved = notes.find(row => row[3] === 'mapped' && fmt(parseDecimal(row[1])) !== row[6]);
  if (!moved) return counts;
  const [id, oldSeconds, , , , , newSeconds] = moved;
  return `${counts}\nNote ${JSON.stringify(id)} moved from ${oldSeconds} s to ${displaySeconds(newSeconds)} s`;
}
function reportUnresolved(rows) {
  const reasons = {
    deleted_or_unresolved: 'No matching source range in the revised cut',
    ambiguous: 'Multiple matching times in the revised cut',
    old_gap_or_outside: 'Time falls in a gap or outside the original cut'
  };
  for (const [id, , , status, , , , candidates] of rows.slice(1)) {
    if (status === 'mapped') continue;
    const times = status === 'ambiguous' ? ': ' + candidates.split(';').map(t => displaySeconds(t) + ' s').join(', ') : '';
    console.error(`Note ${JSON.stringify(id)}: ${reasons[status]} (${status})${times}`);
  }
}
if (require.main === module) {
  try {
    if(process.argv.length!==6) throw Error('usage: node splice.js OLD.otio NEW.otio NOTES.csv RECEIPT.csv');
    const rows=run(...process.argv.slice(2));
    reportUnresolved(rows);
    console.log(`Wrote ${process.argv[5]}: ${summary(rows)}`);
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
module.exports={run,build,receipt,timeline,summary,reportUnresolved};





