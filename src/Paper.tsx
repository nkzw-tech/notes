import { Button, SegmentedControl, Switch } from '@nkzw/design';
import { useState, useLayoutEffect, useRef, type ReactNode } from 'react';
import { exportPDF } from './Attachments.tsx';
type Doc = { body: string; folder: string; title: string };
import { DownloadSimple, ArrowRight, CaretLeft, CaretRight } from './symbols.ts';
function sheets(doc: Doc, margin: boolean, lines: boolean) {
  const pages: Array<HTMLCanvasElement> = [];
  let ctx: CanvasRenderingContext2D;
  let y = 0;
  function page(blank = false) {
    const canvas = document.createElement('canvas');
    canvas.width = 1404;
    canvas.height = 1872;
    pages.push(canvas);
    ctx = canvas.getContext('2d')!;
    ctx.scale(2, 2);
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 702, 936);
    ctx.strokeStyle = '#b7b7b7';
    ctx.lineWidth = 0.8;
    ctx.fillStyle = '#161616';
    ctx.font = 'bold 27px system-ui';
    ctx.fillText(doc.title || 'Untitled', 46, 72, 610);
    ctx.font = '15px system-ui';
    ctx.fillText(blank ? 'Handwritten notes' : doc.folder, 46, 104);
    ctx.fillText(String(pages.length), 635, 104);
    ctx.beginPath();
    ctx.moveTo(46, 126);
    ctx.lineTo(656, 126);
    ctx.stroke();
    if (blank || margin) {
      if (margin) {
        ctx.beginPath();
        ctx.moveTo(446, 144);
        ctx.lineTo(446, 888);
        ctx.stroke();
      }
      if (lines) {
        for (let i = 182; i < 890; i += 32) {
          ctx.beginPath();
          ctx.moveTo(margin ? 465 : 46, i);
          ctx.lineTo(656, i);
          ctx.stroke();
        }
      }
    }
    y = 175;
  }
  const width = margin ? 378 : 602;
  page();
  for (const text of doc.body.split('\n')) {
    const heading = /^#+ /.test(text);
    const font = heading ? 'bold 21px system-ui' : '18px system-ui';
    const line = text
      .replace(/^#+ /, '')
      .replaceAll(/\*\*|__/g, '')
      .replace(/^- \[x\] /, '☑  ')
      .replace(/^- \[ \] /, '☐  ')
      .replace(/^- /, '•  ');
    if (!line) {
      y += 13;
      continue;
    }
    let buf = '';
    function flush() {
      if (y > 879) {
        if (!margin) {
          page(true);
        }
        page();
      }
      ctx.font = font;
      ctx.fillText(buf.trimEnd(), 46, y);
      y += heading ? 36 : 29;
      buf = '';
    }
    for (const word of line.split(/(?<=\s)/)) {
      ctx!.font = font;
      if (buf && ctx!.measureText(buf + word).width > width) {
        flush();
      }
      for (const ch of word) {
        ctx!.font = font;
        if (ctx!.measureText(buf + ch).width > width) {
          flush();
        }
        buf += ch;
      }
    }
    flush();
  }
  if (!margin) {
    page(true);
  }
  return pages;
}
function save(pages: Array<HTMLCanvasElement>, name: string) {
  // Each page is rendered with the same system fonts and geometry as the preview.
  const parts: Array<Uint8Array> = [];
  const offsets = [0];
  let size = 0;
  function put(input: string | Uint8Array) {
    const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
    parts.push(bytes);
    size += bytes.length;
  }
  function obj(body: string, bytes?: Uint8Array) {
    offsets.push(size);
    put(offsets.length - 1 + ' 0 obj\n' + body);
    if (bytes) {
      put('\nstream\n');
      put(bytes);
      put('\nendstream');
    }
    put('\nendobj\n');
  }
  put('%PDF-1.4\n');
  obj('<< /Type /Catalog /Pages 2 0 R >>');
  obj(
    '<< /Type /Pages /Count ' +
      pages.length +
      ' /Kids [' +
      pages.map((_, i) => 3 + i * 3 + ' 0 R').join(' ') +
      '] >>',
  );
  pages.forEach((p, i) => {
    const jpg = Uint8Array.from(atob(p.toDataURL('image/jpeg', 0.96).split(',')[1]), (ch) =>
      ch.charCodeAt(0),
    );
    obj(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 540 720] /Resources << /XObject << /P ' +
        (4 + i * 3) +
        ' 0 R >> >> /Contents ' +
        (5 + i * 3) +
        ' 0 R >>',
    );
    obj(
      '<< /Type /XObject /Subtype /Image /Width 1404 /Height 1872 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' +
        jpg.length +
        ' >>',
      jpg,
    );
    const stream = new TextEncoder().encode('q 540 0 0 720 0 0 cm /P Do Q');
    obj('<< /Length ' + stream.length + ' >>', stream);
  });
  const start = size;
  put('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n');
  offsets.slice(1).forEach((n) => put(String(n).padStart(10, '0') + ' 00000 n \n'));
  put('trailer\n<< /Root 1 0 R /Size ' + offsets.length + ' >>\nstartxref\n' + start + '\n%%EOF\n');
  return exportPDF(
    new Blob(parts as Array<BlobPart>, { type: 'application/pdf' }),
    (name || 'Notes') + '.pdf',
  );
}
export function Paper({
  note,
  onReturn,
  top,
  variant,
}: {
  note: Doc;
  onReturn: () => void;
  top: ReactNode;
  variant: string;
}) {
  const [side, set] = useState(variant === 'margin');
  const [lines, rule] = useState(true);
  const [number, turn] = useState(0);
  const target = useRef<HTMLDivElement>(null);
  const pages = useRef<Array<HTMLCanvasElement>>([]);
  const [length, count] = useState(side ? 1 : 2);
  useLayoutEffect(() => {
    pages.current = sheets(note, side, lines);
    count(pages.current.length);
    turn(0);
    target.current!.replaceChildren(pages.current[0]);
  }, [note, side, lines]);
  function flip(i: number) {
    turn(i);
    target.current!.replaceChildren(pages.current[i]);
  }
  return (
    <div className="col section">
      {top}
      <div className="scroll">
        <div className="printwrap">
          <div className="col gap">
            <h1>{note.title || 'Untitled'}</h1>
            <p>Make room for handwriting on reMarkable.</p>
            <SegmentedControl
              label="Paper layout"
              onChange={(x) => set(x === 'side')}
              options={[
                { label: 'Margin', value: 'side' },
                { label: 'Extra page', value: 'page' },
              ]}
              value={side ? 'side' : 'page'}
            />
            <Switch checked={lines} label="Ruled lines" onChange={rule} />
            <Button action={() => save(pages.current, note.title)} icon={<DownloadSimple />}>
              {window.meetings?.sendPDF ? 'Share PDF' : 'Download PDF'}
            </Button>
            <p>Open the PDF in the reMarkable app or transfer it over USB.</p>
            <Button icon={<ArrowRight />} iconPosition="end" onClick={onReturn} variant="quiet">
              Bring back annotations
            </Button>
          </div>
          <div className="tabletWrap">
            <div className="tablet" ref={target} />
            <div className="row">
              <Button
                aria-label="Previous page"
                disabled={!number}
                icon={<CaretLeft />}
                iconOnly
                onClick={() => flip(number - 1)}
                variant="quiet"
              />
              <small>
                {number + 1} of {length}
              </small>
              <Button
                aria-label="Next page"
                disabled={number + 1 >= length}
                icon={<CaretRight />}
                iconOnly
                onClick={() => flip(number + 1)}
                variant="quiet"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
