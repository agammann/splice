const printableAscii = /^[\x20-\x7e]*$/;
const timecode = /\d\d:\d\d:\d\d:\d\d/.source;
const eventLine = new RegExp(
  `^\\d{3}  AX\\s+V\\s+C\\s+${timecode} ${timecode} (${timecode}) (${timecode})$`
);

function formatTimecode(frame, fps) {
  if (frame < 0 || frame >= fps * 86400) throw Error('timecode outside 24 hours');

  const hours = Math.floor(frame / (fps * 3600));
  const minutes = Math.floor(frame / (fps * 60)) % 60;
  const seconds = Math.floor(frame / fps) % 60;
  const frames = frame % fps;
  return [hours, minutes, seconds, frames].map(value => String(value).padStart(2, '0')).join(':');
}

function parseTimecode(value, fps) {
  const parts = value.split(':').map(Number);
  const [hours, minutes, seconds, frames] = parts;
  if (parts.length !== 4 || hours > 23 || minutes > 59 || seconds > 59 || frames >= fps) {
    throw Error('invalid timecode');
  }
  return ((hours * 60 + minutes) * 60 + seconds) * fps + frames;
}

function markerFrame(id, newSeconds, fps, start) {
  const [numerator, denominator] = newSeconds.split('/').map(BigInt);
  const scaled = numerator * BigInt(fps);
  if (scaled % denominator !== 0n) throw Error(`note ${id} is not frame aligned`);

  const frame = Number(scaled / denominator) + start;
  if (!Number.isSafeInteger(frame)) throw Error('frame outside safe range');
  return frame;
}

function exportEdl(rows, fps, start) {
  if (![24, 25, 30].includes(fps) || !Number.isSafeInteger(start) || start < 0) {
    throw Error('fps must be 24, 25 or 30 and start must be a nonnegative integer frame');
  }

  const lines = ['TITLE: SPLICE MARKERS', 'FCM: NON-DROP FRAME', ''];
  let index = 0;
  for (const row of rows.slice(1)) {
    if (row[3] !== 'mapped') continue;

    const id = row[0];
    const text = row[2];
    const frame = markerFrame(id, row[6], fps, start);
    index++;
    if (index > 999) throw Error('EDL limit is 999 markers');
    if (!printableAscii.test(id) || !printableAscii.test(text)) {
      throw Error('EDL names and text require printable ASCII');
    }

    const eventNumber = String(index).padStart(3, '0');
    const range = `${formatTimecode(frame, fps)} ${formatTimecode(frame + 1, fps)}`;
    lines.push(
      `${eventNumber}  AX       V     C        ${range} ${range}`,
      '* ResolveColorBlue',
      `* FROM CLIP NAME: ${id}: ${text}`,
      ''
    );
  }
  return lines.join('\n');
}

function parseEdl(text, fps) {
  const events = [];
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(eventLine);
    if (!match) continue;

    const [, recordIn, recordOut] = match;
    const frame = parseTimecode(recordIn, fps);
    if (parseTimecode(recordOut, fps) !== frame + 1) throw Error('not a point marker');
    events.push(frame);
  }
  return events;
}

if (require.main === module) {
  try {
    if (process.argv.length !== 9) {
      throw Error('usage: node edl.js OLD.otio NEW.otio NOTES.csv RECEIPT.csv MARKERS.edl FPS START_FRAME');
    }
    const [oldCut, newCut, notes, receipt, edl, fps, start] = process.argv.slice(2);
    if (!start.trim()) throw Error('START_FRAME must not be blank');
    const splice = require('./splice');
    const rows = splice.build(oldCut, newCut, notes);
    const content = exportEdl(rows, Number(fps), Number(start));
    require('./safe-output').writeNewFiles([
      [receipt, splice.receipt(rows)],
      [edl, content]
    ]);
    splice.reportUnresolved(rows);
    console.log(`Wrote ${receipt} and ${edl}: ${splice.summary(rows)}`);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}

module.exports = { exportEdl, parseEdl };
