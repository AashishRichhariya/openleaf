/*
 * Reads the PDFs Chromium makes (page.pdf), without a PDF library: its pages in order, the text each
 * page shows, and the addresses its links open. Enough for the print tests' rules, not a general
 * PDF reader: it knows what Chromium (Skia) writes, which is plain objects, Flate streams, and fonts
 * with a ToUnicode map.
 */
import zlib from 'node:zlib';

export interface PdfPage {
  /** The page's text, in drawing order, runs joined with a space */
  text: string;
  /** Where its links go */
  links: string[];
  /** Its size in points, [width, height] */
  size: [number, number];
}

interface PdfObject {
  dict: string;
  stream?: Buffer;
}

function objects(pdf: Buffer): Map<number, PdfObject> {
  const source = pdf.toString('latin1');
  const found = new Map<number, PdfObject>();
  const start = /(\d+) 0 obj\b/g;
  let match: RegExpExecArray | null;
  while ((match = start.exec(source))) {
    const from = match.index + match[0].length;
    const end = source.indexOf('endobj', from);
    const body = source.slice(from, end);
    const streamAt = body.search(/\bstream\r?\n/);
    if (streamAt < 0) {
      found.set(Number(match[1]), { dict: body });
    } else {
      const dict = body.slice(0, streamAt);
      const dataStart = from + streamAt + body.slice(streamAt).match(/^stream\r?\n/)![0].length;
      const dataEnd = source.lastIndexOf('endstream', end);
      let data = pdf.subarray(dataStart, dataEnd);
      if (/\/FlateDecode/.test(dict)) {
        data = zlib.inflateSync(data, { finishFlush: zlib.constants.Z_SYNC_FLUSH });
      }
      found.set(Number(match[1]), { dict, stream: data });
    }
    start.lastIndex = end;
  }
  return found;
}

const ref = (dict: string, key: string): number | null => {
  const match = dict.match(new RegExp(`/${key}\\s+(\\d+) 0 R`));
  return match ? Number(match[1]) : null;
};

const refs = (value: string): number[] => [...value.matchAll(/(\d+) 0 R/g)].map((m) => Number(m[1]));

/** A dictionary value `<< ... >>` after `/key`, inline or referenced */
function subDict(all: Map<number, PdfObject>, dict: string, key: string): string {
  const at = dict.search(new RegExp(`/${key}\\b`));
  if (at < 0) return '';
  const rest = dict.slice(at + key.length + 1).trimStart();
  if (/^\d+ 0 R/.test(rest)) return all.get(Number(rest.match(/^\d+/)![0]))?.dict ?? '';
  if (!rest.startsWith('<<')) return '';
  let depth = 0;
  for (let i = 0; i < rest.length - 1; i += 1) {
    if (rest.startsWith('<<', i)) {
      depth += 1;
      i += 1;
    } else if (rest.startsWith('>>', i)) {
      depth -= 1;
      i += 1;
      if (depth === 0) return rest.slice(0, i + 1);
    }
  }
  return rest;
}

const hexBytes = (hex: string) => Buffer.from(hex.replace(/\s+/g, ''), 'hex');

/** A font's ToUnicode map: glyph code → text */
function toUnicode(cmap: string): Map<number, string> {
  const map = new Map<number, string>();
  const utf16 = (hex: string) => {
    const bytes = hexBytes(hex);
    let out = '';
    for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode(bytes.readUInt16BE(i));
    return out;
  };
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const [, from, to] of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      map.set(parseInt(from, 16), utf16(to));
    }
  }
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const [, lo, hi, to, list] of block[1].matchAll(
      /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]*)\])/g,
    )) {
      const first = parseInt(lo, 16);
      const last = parseInt(hi, 16);
      if (to) {
        const base = utf16(to);
        for (let code = first; code <= last; code += 1) {
          const last = base.charCodeAt(base.length - 1) + code - first;
          map.set(code, base.slice(0, -1) + String.fromCharCode(last));
        }
      } else {
        const targets = [...list.matchAll(/<([0-9a-fA-F]+)>/g)].map((m) => utf16(m[1]));
        targets.forEach((target, index) => map.set(first + index, target));
      }
    }
  }
  return map;
}

/** A content stream's text: the strings it shows, decoded through each font's map */
interface Font {
  map: Map<number, string>;
  /** Bytes per glyph code: 2 for composite (Type0) fonts */
  bytes: number;
}

function pageText(content: string, fonts: Map<string, Font>): string {
  const runs: string[] = [];
  let font: Font | undefined;
  let run = '';
  const show = (bytes: Buffer) => {
    if (!font) return;
    for (let i = 0; i + font.bytes - 1 < bytes.length; i += font.bytes) {
      const code = font.bytes === 2 ? bytes.readUInt16BE(i) : bytes[i];
      run += font.map.get(code) ?? '';
    }
  };
  const tokens = content.matchAll(/\/([^\s/<>[\]()]+)\s+[\d.]+\s+Tf|<([0-9a-fA-F\s]*)>|\(((?:\\.|[^\\)])*)\)|\b(ET|BT)\b/g);
  for (const [, fontName, hex, literal, op] of tokens) {
    if (fontName) font = fonts.get(fontName);
    else if (hex !== undefined) show(hexBytes(hex));
    else if (literal !== undefined) show(Buffer.from(literal.replace(/\\(.)/g, '$1'), 'latin1'));
    else if (op === 'ET' && run) {
      runs.push(run);
      run = '';
    }
  }
  if (run) runs.push(run);
  return runs.join(' ');
}

/** The pages of a PDF, in order */
export function readPdf(pdf: Buffer): PdfPage[] {
  const all = objects(pdf);
  const catalog = [...all.values()].find((object) => /\/Type\s*\/Catalog\b/.test(object.dict));
  const pageIds: number[] = [];
  const walk = (id: number) => {
    const node = all.get(id);
    if (!node) return;
    if (/\/Type\s*\/Pages\b/.test(node.dict)) {
      const kids = node.dict.match(/\/Kids\s*\[([^\]]*)\]/);
      for (const kid of refs(kids?.[1] ?? '')) walk(kid);
    } else {
      pageIds.push(id);
    }
  };
  walk(ref(catalog?.dict ?? '', 'Pages') ?? -1);

  return pageIds.map((id) => {
    const page = all.get(id)!.dict;
    const resources = subDict(all, page, 'Resources');
    const fontDict = subDict(all, resources, 'Font');
    const fonts = new Map<string, Font>();
    for (const [, name, fontId] of fontDict.matchAll(/\/([^\s/<>]+)\s+(\d+) 0 R/g)) {
      const fontObject = all.get(Number(fontId))?.dict ?? '';
      const cmapId = ref(fontObject, 'ToUnicode');
      const cmap = cmapId === null ? '' : all.get(cmapId)?.stream?.toString('latin1') ?? '';
      fonts.set(name, { map: toUnicode(cmap), bytes: /\/Type0\b/.test(fontObject) ? 2 : 1 });
    }
    const contents = page.match(/\/Contents\s*(\[[^\]]*\]|\d+ 0 R)/)?.[1] ?? '';
    const content = refs(contents).map((c) => all.get(c)?.stream?.toString('latin1') ?? '').join('\n');
    const annots = page.match(/\/Annots\s*(\[[^\]]*\]|\d+ 0 R)/)?.[1] ?? '';
    const links = refs(annots)
      .map((a) => all.get(a)?.dict.match(/\/URI\s*\(((?:\\.|[^\\)])*)\)/)?.[1])
      .filter((uri): uri is string => !!uri)
      .map((uri) => uri.replace(/\\(.)/g, '$1'));
    const box = page.match(/\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/);
    const [x0, y0, x1, y1] = box ? box.slice(1).map(Number) : [0, 0, 0, 0];
    const size: [number, number] = [x1 - x0, y1 - y0];
    return { text: pageText(content, fonts), links, size };
  });
}

/** Text without any spacing, to find words however the PDF spaced or split them */
export const squeezed = (value: string) => value.replace(/\s+/g, '');

/** Letters a font may draw as one glyph. Firefox's PDFs map such a glyph to U+0000 */
const LIGATURES = /ffi|ffl|ff|fi|fl|tt/g;

/**
 * Where `phrase` is in a PDF's `text`, from `from` on, whatever the spacing, and with each ligature
 * found as written or as Firefox writes it; -1 if it isn't. Positions are in the squeezed text.
 */
export function findText(text: string, phrase: string, from = 0): number {
  const pattern = squeezed(phrase)
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(LIGATURES, (letters) => `(?:${letters}|\u0000)`);
  const search = new RegExp(pattern, 'g');
  search.lastIndex = from;
  return search.exec(squeezed(text))?.index ?? -1;
}
