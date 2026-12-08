// Official form output: the real form (Adobe XFA) with the data
// inserted. Opens in Adobe Acrobat / Reader on Mac or PC like a hand-filled form.
// Works by appending an incremental update that replaces the form's data packet.
// No dependencies.

const CHECKBOXES_ZERO = true; // unchecked boxes are stored as "0", as Acrobat does

function xmlEsc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/\r\n?|\n/g, '&#xD;');
}

const utf8 = s => new TextEncoder().encode(s);
const latin1 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return s; };

/** Fill the datasets skeleton. checkFields: Set of checkbox field names. */
export function buildDatasets(v, skeleton, checkFields) {
  return skeleton.replace(/\{\{([A-Za-z0-9_]+)\}\}/g, (_, name) => {
    let val = v[name];
    if (checkFields.has(name)) return (val === '1' || val === 1 || val === true) ? '1' : (CHECKBOXES_ZERO ? '0' : '');
    if (val === undefined || val === null) return '';
    return xmlEsc(val);
  });
}

/**
 * @param templateBytes  Uint8Array of the blank form template (from the app data file)
 * @param meta           { datasetsObj }
 * @param datasetsXml    filled datasets XML (string)
 * @returns Uint8Array   the official form with the data
 */
export function fillOfficialForm(templateBytes, meta, datasetsXml) {
  const tail = latin1(templateBytes.subarray(Math.max(0, templateBytes.length - 2048)));
  const prev = parseInt(tail.slice(tail.lastIndexOf('startxref') + 9).trim(), 10);
  const tr = tail.slice(tail.lastIndexOf('trailer'), tail.lastIndexOf('startxref'));
  const get = re => (tr.match(re) || [])[1];
  const size = parseInt(get(/\/Size\s+(\d+)/), 10);
  const root = get(/\/Root\s+(\d+\s+\d+\s+R)/);
  const info = get(/\/Info\s+(\d+\s+\d+\s+R)/);
  const id = get(/\/ID\s*(\[[^\]]*\])/);
  if (!prev || !size || !root) throw new Error('Unexpected form template structure');

  const body = utf8(datasetsXml);
  const n = meta.datasetsObj;
  const head = utf8(`\n${n} 0 obj\n<< /Length ${body.length} >>\nstream\n`);
  const foot = utf8(`\nendstream\nendobj\n`);
  const objOffset = templateBytes.length + 1; // after the leading newline
  const xrefOffset = templateBytes.length + head.length + body.length + foot.length;
  const xref = utf8(
    `xref\n0 1\n0000000000 65535 f \n${n} 1\n${String(objOffset).padStart(10, '0')} 00000 n \n` +
    `trailer\n<< /Size ${size} /Root ${root}${info ? ` /Info ${info}` : ''}${id ? ` /ID ${id}` : ''} /Prev ${prev} >>\n` +
    `startxref\n${xrefOffset}\n%%EOF\n`);

  const out = new Uint8Array(templateBytes.length + head.length + body.length + foot.length + xref.length);
  let o = 0;
  for (const part of [templateBytes, head, body, foot, xref]) { out.set(part, o); o += part.length; }
  return out;
}
