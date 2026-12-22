import { Fragment, type ReactNode } from 'react';

interface Props {
  text: string;
}

/**
 * Lightweight, zero-dependency, XSS-safe Markdown renderer (pure JSX, no dangerouslySetInnerHTML).
 * Renders headings, bullet/numbered lists, bold, italic, inline code, code blocks, quotes, and https links.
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
          className="underline font-medium"
          style={{ color: 'var(--brand)' }}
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

export function MarkdownMessage({ text }: Props) {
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

    // Headings (#, ##, ###)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const content = headingMatch[2]!;
      const cls =
        level === 1
          ? 'text-base font-bold pt-1'
          : level === 2
            ? 'text-[0.98em] font-bold pt-1'
            : 'text-[0.94em] font-semibold pt-0.5';
      blocks.push(
        <p key={`b-${blockKey++}`} className={cls}>
          {renderInline(content, `h-${blockKey}`)}
        </p>
      );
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
      blocks.push(
        <blockquote
          key={`b-${blockKey++}`}
          className="border-l-2 pl-3 py-0.5 text-[0.95em] space-y-1"
          style={{ borderColor: 'var(--brand)', color: 'var(--muted)' }}
        >
          {quoteLines.map((ql, qi) => (
            <p key={qi}>{renderInline(ql, `q-${blockKey}-${qi}`)}</p>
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
      blocks.push(
        <ul
          key={`b-${blockKey++}`}
          className="list-disc pl-5 space-y-1"
        >
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, `ul-${blockKey}-${idx}`)}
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
      blocks.push(
        <ol
          key={`b-${blockKey++}`}
          className="list-decimal pl-5 space-y-1"
        >
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, `ol-${blockKey}-${idx}`)}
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
        /^([-*_])\1{2,}$/.test(cur)
      ) {
        break;
      }
      paraLines.push(lines[i] ?? '');
      i += 1;
    }

    blocks.push(
      <p key={`b-${blockKey++}`} className="leading-relaxed">
        {paraLines.map((pl, pi) => (
          <Fragment key={pi}>
            {pi > 0 && <br />}
            {renderInline(pl, `p-${blockKey}-${pi}`)}
          </Fragment>
        ))}
      </p>
    );
  }

  return <div className="space-y-2">{blocks}</div>;
}
