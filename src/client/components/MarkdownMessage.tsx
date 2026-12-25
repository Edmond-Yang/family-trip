import { Fragment, type ReactNode } from 'react';

export interface MarkdownMessageProps {
  text: string;
}

type CellAlign = 'left' | 'center' | 'right';

const TABLE_SEP_PATTERN =
  /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?$/;

function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  const stripped = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  return stripped.split('|').map((cell) => cell.trim());
}

function parseTableAlignments(sepLine: string): CellAlign[] {
  return splitTableRow(sepLine).map((cell) => {
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  });
}

function isTableStart(lines: string[], idx: number): boolean {
  const header = (lines[idx] ?? '').trim();
  const sep = (lines[idx + 1] ?? '').trim();
  if (!header || !sep || !header.includes('|')) return false;
  return TABLE_SEP_PATTERN.test(sep);
}

/**
 * Lightweight, zero-dependency, XSS-safe Markdown renderer (pure JSX, no dangerouslySetInnerHTML).
 * Renders semantic headings, tables, bullet/numbered lists, bold, italic, inline code,
 * code blocks, quotes, horizontal rules, and https links.
 */
function renderInline(line: string, keyPrefix: string): ReactNode[] {
  const tokens: ReactNode[] = [];
  const pattern =
    /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let partIdx = 0;

  while ((match = pattern.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(line.slice(lastIndex, match.index));
    }
    const raw = match[0];
    const key = `${keyPrefix}-${partIdx++}`;
    if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push(
        <code
          key={key}
          className="rounded-md px-1.5 py-0.5 font-mono text-[0.88em]"
          style={{ background: 'var(--card)', color: 'var(--ink)' }}
        >
          {raw.slice(1, -1)}
        </code>
      );
    } else if (
      (raw.startsWith('**') && raw.endsWith('**')) ||
      (raw.startsWith('__') && raw.endsWith('__'))
    ) {
      tokens.push(
        <strong key={key} className="font-bold">
          {raw.slice(2, -2)}
        </strong>
      );
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      tokens.push(
        <em key={key} className="italic">
          {raw.slice(1, -1)}
        </em>
      );
    } else if (match[2] && match[3]) {
      tokens.push(
        <a
          key={key}
          href={match[3]}
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-2 font-medium"
          style={{ color: 'var(--brand-text, var(--brand))' }}
        >
          {match[2]}
        </a>
      );
    } else {
      tokens.push(raw);
    }
    lastIndex = match.index + raw.length;
  }

  if (lastIndex < line.length) {
    tokens.push(line.slice(lastIndex));
  }
  return tokens;
}

export function MarkdownMessage({ text }: MarkdownMessageProps) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];

  let i = 0;
  let blockKey = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(
        <pre
          key={`b-${blockKey++}`}
          className="overflow-x-auto rounded-xl p-3 font-mono text-xs leading-relaxed"
          style={{
            background: 'var(--card)',
            border: '1px solid var(--border)',
          }}
        >
          <code>{codeLines.join('\n')}</code>
        </pre>
      );
      continue;
    }

    // Markdown table (| col | col |)
    if (isTableStart(lines, i)) {
      const headerCells = splitTableRow(lines[i] ?? '');
      const aligns = parseTableAlignments(lines[i + 1] ?? '');
      const colCount = Math.max(headerCells.length, aligns.length);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length) {
        const cur = (lines[i] ?? '').trim();
        if (!cur || !cur.includes('|') || cur.startsWith('```')) {
          break;
        }
        bodyRows.push(splitTableRow(cur));
        i += 1;
      }
      const key = blockKey++;
      blocks.push(
        <div
          key={`b-${key}`}
          className="my-1.5 overflow-x-auto rounded-xl border"
          style={{ borderColor: 'var(--border)', background: 'var(--card)' }}
        >
          <table className="w-full border-collapse text-[0.92em]">
            <thead>
              <tr style={{ background: 'var(--subtle)' }}>
                {Array.from({ length: colCount }, (_, ci) => {
                  const cell = headerCells[ci] ?? '';
                  const align = aligns[ci] ?? 'left';
                  return (
                    <th
                      key={ci}
                      className="border-b px-2.5 py-2 font-semibold whitespace-nowrap"
                      style={{
                        borderColor: 'var(--border)',
                        color: 'var(--ink)',
                        textAlign: align,
                      }}
                    >
                      {renderInline(cell, `th-${key}-${ci}`)}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((row, ri) => (
                <tr key={ri}>
                  {Array.from({ length: colCount }, (_, ci) => {
                    const cell = row[ci] ?? '';
                    const align = aligns[ci] ?? 'left';
                    return (
                      <td
                        key={ci}
                        className="border-t px-2.5 py-1.5 leading-snug"
                        style={{
                          borderColor: 'var(--border)',
                          color: 'var(--ink)',
                          textAlign: align,
                        }}
                      >
                        {renderInline(cell, `td-${key}-${ri}-${ci}`)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Horizontal rule
    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      blocks.push(
        <hr
          key={`b-${blockKey++}`}
          className="my-2 border-t"
          style={{ borderColor: 'var(--border)' }}
        />
      );
      i += 1;
      continue;
    }

    // Semantic Headings (#, ## -> h3; ###, #### -> h4)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const content = headingMatch[2]!;
      const key = blockKey++;
      if (level <= 2) {
        blocks.push(
          <h3
            key={`b-${key}`}
            className="pt-1.5 text-[1.08em] font-bold leading-snug tracking-tight"
          >
            {renderInline(content, `h-${key}`)}
          </h3>
        );
      } else {
        blocks.push(
          <h4
            key={`b-${key}`}
            className="pt-1 text-[1.02em] font-semibold leading-snug"
          >
            {renderInline(content, `h-${key}`)}
          </h4>
        );
      }
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('>')) {
        quoteLines.push((lines[i] ?? '').trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const key = blockKey++;
      blocks.push(
        <blockquote
          key={`b-${key}`}
          className="border-l-2 pl-3 py-0.5 text-[0.95em] space-y-1"
          style={{
            borderColor: 'var(--brand-text, var(--brand))',
            color: 'var(--muted)',
          }}
        >
          {quoteLines.map((ql, qi) => (
            <p key={qi}>{renderInline(ql, `q-${key}-${qi}`)}</p>
          ))}
        </blockquote>
      );
      continue;
    }

    // Unordered list (- / * / •)
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test((lines[i] ?? '').trim())) {
        items.push((lines[i] ?? '').trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      const key = blockKey++;
      blocks.push(
        <ul key={`b-${key}`} className="list-disc pl-5 space-y-1">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, `ul-${key}-${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list (1. / 2.)
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test((lines[i] ?? '').trim())) {
        items.push((lines[i] ?? '').trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      const key = blockKey++;
      blocks.push(
        <ol key={`b-${key}`} className="list-decimal pl-5 space-y-1">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, `ol-${key}-${idx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Regular paragraph (group consecutive plain lines)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = (lines[i] ?? '').trim();
      if (
        !cur ||
        cur.startsWith('```') ||
        cur.startsWith('>') ||
        /^#{1,4}\s+/.test(cur) ||
        /^[-*•]\s+/.test(cur) ||
        /^\d+\.\s+/.test(cur) ||
        /^([-*_])\1{2,}$/.test(cur) ||
        isTableStart(lines, i)
      ) {
        break;
      }
      paraLines.push(lines[i] ?? '');
      i += 1;
    }

    const key = blockKey++;
    blocks.push(
      <p key={`b-${key}`} className="leading-relaxed">
        {paraLines.map((pl, pi) => (
          <Fragment key={pi}>
            {pi > 0 && <br />}
            {renderInline(pl, `p-${key}-${pi}`)}
          </Fragment>
        ))}
      </p>
    );
  }

  return <div className="space-y-2">{blocks}</div>;
}
