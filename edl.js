const fs=require('node:fs');
function tc(frame,fps){if(frame<0||frame>=fps*86400)throw Error('timecode outside 24 hours'); let f=frame%fps, s=Math.floor(frame/fps)%60,m=Math.floor(frame/(fps*60))%60,h=Math.floor(frame/(fps*3600));return [h,m,s,f].map(x=>String(x).padStart(2,'0')).join(':')}
function fromTC(s,fps){let a=s.split(':').map(Number); if(a.length!==4||a[0]>23||a[1]>59||a[2]>59||a[3]>=fps)throw Error('invalid timecode');return ((a[0]*60+a[1])*60+a[2])*fps+a[3]}
function exportEdl(rows,fps,start){if(![24,25,30].includes(fps)||!Number.isSafeInteger(start)||start<0)throw Error('fps must be 24, 25 or 30 and start must be a nonnegative integer frame');let lines=['TITLE: SPLICE MARKERS','FCM: NON-DROP FRAME',''];let index=0;for(const r of rows.slice(1)){if(r[3]!=='mapped')continue;let [n,d]=r[6].split('/').map(BigInt); let frames=n*BigInt(fps);if(frames%d!==0n)throw Error(`note ${r[0]} is not frame aligned`); let frame=Number(frames/d)+start;if(!Number.isSafeInteger(frame))throw Error('frame outside safe range');if(++index>999)throw Error('EDL limit is 999 markers');if(!/^[\x20-\x7e]*$/.test(r[0])||!/^[\x20-\x7e]*$/.test(r[2]))throw Error('EDL names and text require printable ASCII');let a=tc(frame,fps), b=tc(frame+1,fps);lines.push(`${String(index).padStart(3,'0')}  AX       V     C        ${a} ${b} ${a} ${b}`, '* ResolveColorBlue', `* FROM CLIP NAME: ${r[0]}: ${r[2]}`, '')}return lines.join('\n')}
function parseEdl(text,fps){let events=[];for(const line of text.split(/\r?\n/)){let m=line.match(/^\d{3}  AX\s+V\s+C\s+(\d\d:\d\d:\d\d:\d\d) (\d\d:\d\d:\d\d:\d\d) (\d\d:\d\d:\d\d:\d\d) (\d\d:\d\d:\d\d:\d\d)$/);if(m){let f=fromTC(m[3],fps);if(fromTC(m[4],fps)!==f+1)throw Error('not a point marker');events.push(f)}}return events}
if (require.main === module) {
  try {
    if(process.argv.length!==9)throw Error('usage: node edl.js OLD.otio NEW.otio NOTES.csv RECEIPT.csv MARKERS.edl FPS START_FRAME');
    let [old,nw,notes,receipt,edl,fps,start]=process.argv.slice(2);
    let splice=require('./splice');
    let rows=splice.build(old,nw,notes);
    let content=exportEdl(rows,Number(fps),Number(start));
    require('./safe-output').writeNewFiles([[receipt,splice.receipt(rows)],[edl,content]]);
    splice.reportUnresolved(rows);
    console.log(`Wrote ${receipt} and ${edl}: ${splice.summary(rows)}`);
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
module.exports={exportEdl,parseEdl};


