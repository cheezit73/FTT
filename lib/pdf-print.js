// Print-ready form: the blank form (vector, drawn from the official template)
// plus the data, as a standard PDF that opens and prints anywhere (iPad included).
// No dependencies. Input `v` is keyed by the official XFA field names.

const CP1252 = { 0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
  0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92,
  0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A,
  0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F };

export function toWinAnsi(s) {
  let out = '';
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    if (c < 0x80 || (c >= 0xA0 && c <= 0xFF)) out += String.fromCharCode(c);
    else if (CP1252[c]) out += String.fromCharCode(CP1252[c]);
    else out += '?';
  }
  return out;
}

function pdfStr(bin) {
  let o = '(';
  for (let i = 0; i < bin.length; i++) {
    const c = bin.charCodeAt(i), ch = bin[i];
    if (ch === '(' || ch === ')' || ch === '\\') o += '\\' + ch;
    else if (c < 32 || c > 126) o += '\\' + c.toString(8).padStart(3, '0');
    else o += ch;
  }
  return o + ')';
}

const f2 = n => (Math.round(n * 100) / 100).toString();

export function textWidth(bin, font, size, widths) {
  const w = widths[font]; let t = 0;
  for (let i = 0; i < bin.length; i++) t += w[bin.charCodeAt(i)] || 500;
  return t * size / 1000;
}

// Word-wrap one paragraph (already WinAnsi) to a width.
export function wrap(bin, font, size, maxW, widths) {
  if (bin === '') return [''];
  const words = bin.split(' '); const lines = []; let cur = '';
  for (const w of words) {
    const tryL = cur === '' ? w : cur + ' ' + w;
    if (textWidth(tryL, font, size, widths) <= maxW || cur === '') {
      if (cur === '' && textWidth(w, font, size, widths) > maxW) {
        // break a single over-long word
        let piece = '';
        for (const ch of w) { if (textWidth(piece + ch, font, size, widths) > maxW) { lines.push(piece); piece = ch; } else piece += ch; }
        cur = piece;
      } else cur = tryL;
    } else { lines.push(cur); cur = w; }
  }
  lines.push(cur);
  return lines;
}

const DATA_FONT = 'F3', DATA_FACE = 'Times-Roman';
const CHECKED = x => x === '1' || x === 1 || x === true;

/**
 * @param v        values keyed by XFA field name
 * @param assets   { blankP1, blankP2, fieldmap, widths }
 * @returns Uint8Array (the PDF file)
 */
export function buildPrintPdf(v, assets) {
  const { blankP1, blankP2, fieldmap, widths } = assets;
  const contHeader = assets.contHeader || 'COMMENTS (continued)';
  const over = { Page1: [], Page2: [] };
  const commentsCont = [];

  for (const f of fieldmap) {
    const val = v[f.name];
    if (val === undefined || val === null || val === '') continue;
    const ops = over[f.page];
    if (f.ui === 'checkButton') {
      if (!CHECKED(val)) continue;
      const [bx, by, bw] = f.box;
      // vector check mark (no font needed, renders identically everywhere)
      const P = (px, py) => `${f2(bx + px * bw)} ${f2(by + py * bw)}`;
      ops.push(`q ${f2(bw * 0.11)} w 1 J 1 j ${P(0.15, 0.5)} m ${P(0.4, 0.18)} l ${P(0.88, 0.92)} l S Q`);
      continue;
    }
    const [cx, cy, cw, ch] = f.content;
    const size = 10;
    if (f.multiLine) {
      // COMMENTS: wrap, flow onto continuation pages if needed
      const lh = 11.5, top = cy + ch - size * 0.9, bottom = cy + 2;
      const paras = String(val).replace(/\r\n?/g, '\n').split('\n');
      const lines = [];
      for (const p of paras) lines.push(...wrap(toWinAnsi(p), DATA_FACE, size, cw, widths));
      let y = top, i = 0;
      for (; i < lines.length && y >= bottom; i++, y -= lh)
        if (lines[i]) ops.push(`BT /${DATA_FONT} ${size} Tf ${f2(cx)} ${f2(y)} Td ${pdfStr(lines[i])} Tj ET`);
      if (i < lines.length) commentsCont.push(...lines.slice(i));
      continue;
    }
    const bin = toWinAnsi(val);
    const tw = textWidth(bin, DATA_FACE, size, widths);
    let x = cx;
    if (f.hAlign === 'center') x = cx + (cw - tw) / 2;
    else if (f.hAlign === 'right') x = cx + cw - tw;
    const y = f.vAlign === 'top' ? cy + ch - size * 0.9 : f.vAlign === 'middle' ? cy + ch / 2 - size * 0.33 : cy + 2.2;
    ops.push(`BT /${DATA_FONT} ${size} Tf ${f2(x)} ${f2(y)} Td ${pdfStr(bin)} Tj ET`);
  }

  const pages = [
    blankP1 + '\n0 0 0 rg\n' + over.Page1.join('\n'),
    blankP2 + '\n0 0 0 rg\n' + over.Page2.join('\n'),
  ];
  // continuation page(s) for long comments
  let rest = commentsCont;
  while (rest.length) {
    const ops = ['0 0 0 RG 0 0 0 rg', `BT /F1 8 Tf 18 772 Td ${pdfStr(toWinAnsi(contHeader))} Tj ET`,
      '0.5 w 18 766 m 594 766 l S'];
    let y = 750, i = 0;
    for (; i < rest.length && y > 40; i++, y -= 11.5) if (rest[i]) ops.push(`BT /${DATA_FONT} 10 Tf 20 ${f2(y)} Td ${pdfStr(rest[i])} Tj ET`);
    pages.push(ops.join('\n'));
    rest = rest.slice(i);
  }
  return writePdf(pages, v.__title || 'Training form', assets.sigImage);
}

/** sig: the instructor's signature from the private app data, drawn in the signature box on page 2. */
function writePdf(contents, title, sig) {
  const objs = [];
  const add = s => { objs.push(s); return objs.length; };
  const fonts = {
    F1: add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'),
    F2: add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'),
    F3: add('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>'),
    F4: add('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold /Encoding /WinAnsiEncoding >>'),
    F5: add('<< /Type /Font /Subtype /Type1 /BaseFont /ZapfDingbats >>'),
  };
  const fontRes = `/Font << ${Object.entries(fonts).map(([k, n]) => `/${k} ${n} 0 R`).join(' ')} >>`;
  let res = `<< ${fontRes} >>`, res2 = res;
  if (sig && contents.length > 1) {
    const g = atob(sig.gray), a = atob(sig.alpha);
    const mask = add(`<< /Type /XObject /Subtype /Image /Width ${sig.w} /Height ${sig.h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${a.length} >>\nstream\n${a}\nendstream`);
    const ink = sig.color || '1A3E9A';   // blue ink; every pixel of the base image is index 0 of this one-colour palette
    const img = add(`<< /Type /XObject /Subtype /Image /Width ${sig.w} /Height ${sig.h} /ColorSpace [/Indexed /DeviceRGB 0 <${ink}>] /BitsPerComponent 8 /Filter /FlateDecode /SMask ${mask} 0 R /Length ${g.length} >>\nstream\n${g}\nendstream`);
    res2 = `<< ${fontRes} /XObject << /Sig ${img} 0 R >> >>`;
    contents = contents.slice(); contents[1] += `\nq ${sig.W} 0 0 ${sig.H} ${sig.x} ${sig.y} cm /Sig Do Q`;
  }
  const pagesId = objs.length + 1; objs.push(null);
  const kids = [];
  for (const [i, c] of contents.entries()) {
    const cid = add(`<< /Length ${c.length} >>\nstream\n${c}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources ${i === 1 ? res2 : res} /Contents ${cid} 0 R >>`));
  }
  objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  const catalog = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  const info = add(`<< /Title ${pdfStr(toWinAnsi(title))} /Producer (FTT) >>`);
  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xFF;
  return bytes;
}
