import { Fragment, type ReactNode } from "react";
import type { ImageAttachment } from "@/lib/types";

type MessageBlock =
  | {
      type: "text";
      content: string;
    }
  | {
      type: "code";
      language: string;
      content: string;
    };

type MarkdownBlock =
  | {
      type: "heading";
      level: number;
      content: string;
    }
  | {
      type: "paragraph";
      content: string;
    }
  | {
      type: "unordered-list";
      items: string[];
    }
  | {
      type: "ordered-list";
      items: string[];
    }
  | {
      type: "blockquote";
      content: string;
    };

export function MessageContent({
  content,
  role,
  imageAttachment
}: {
  content: string;
  role?: "user" | "assistant";
  imageAttachment?: ImageAttachment | null;
}) {
  const displayContent = role === "assistant" ? extractFinalResultForDisplay(content) : content;

  return (
    <div className="message-content">
      {imageAttachment ? (
        <figure className="message-image">
          <img src={imageAttachment.dataUrl} alt="Roku preview screenshot" />
        </figure>
      ) : null}
      {parseMessageBlocks(displayContent).map((block, index) =>
        block.type === "code" ? (
          <CodeBlock key={`code-${index}`} language={block.language} code={block.content} />
        ) : (
          <TextBlock key={`text-${index}`} content={block.content} />
        )
      )}
    </div>
  );
}

function parseMessageBlocks(content: string): MessageBlock[] {
  const blocks: MessageBlock[] = [];
  const fencePattern = /```([a-zA-Z0-9_+-]*)\r?\n([\s\S]*?)```/g;
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = fencePattern.exec(content)) !== null) {
    if (match.index > cursor) {
      blocks.push({
        type: "text",
        content: content.slice(cursor, match.index)
      });
    }

    blocks.push({
      type: "code",
      language: normalizeLanguage(match[1]),
      content: match[2].replace(/\n$/, "")
    });
    cursor = match.index + match[0].length;
  }

  if (cursor < content.length) {
    blocks.push({
      type: "text",
      content: content.slice(cursor)
    });
  }

  return blocks.length > 0 ? blocks : [{ type: "text", content }];
}

function extractFinalResultForDisplay(content: string) {
  const normalized = content.replace(/\r\n/g, "\n").trim();

  if (!normalized) {
    return content;
  }

  const lines = normalized.split("\n");
  const finalResultIndex = lines.findIndex((line) => isFinalResultHeading(line.trim()));

  if (finalResultIndex === -1) {
    return content;
  }

  const extracted = lines.slice(finalResultIndex + 1).join("\n").trim();
  return extracted || content;
}

function isFinalResultHeading(line: string) {
  return /^#{1,6}\s*Final result\s*$/i.test(line) || /^Final result:\s*$/i.test(line);
}

function TextBlock({ content }: { content: string }) {
  const blocks = parseMarkdownBlocks(content);

  if (blocks.length === 0) {
    return null;
  }

  return (
    <div className="message-markdown">
      {blocks.map((block, index) => {
        if (block.type === "heading") {
          const HeadingTag = getHeadingTag(block.level);
          return (
            <HeadingTag key={`heading-${index}`} className={`message-heading message-heading-${block.level}`}>
              {renderInlineContent(block.content, `heading-${index}`)}
            </HeadingTag>
          );
        }

        if (block.type === "unordered-list") {
          return (
            <ul key={`ul-${index}`} className="message-list">
              {block.items.map((item, itemIndex) => (
                <li key={`ul-${index}-${itemIndex}`}>
                  {renderInlineContent(item, `ul-${index}-${itemIndex}`)}
                </li>
              ))}
            </ul>
          );
        }

        if (block.type === "ordered-list") {
          return (
            <ol key={`ol-${index}`} className="message-list message-list-ordered">
              {block.items.map((item, itemIndex) => (
                <li key={`ol-${index}-${itemIndex}`}>
                  {renderInlineContent(item, `ol-${index}-${itemIndex}`)}
                </li>
              ))}
            </ol>
          );
        }

        if (block.type === "blockquote") {
          return (
            <blockquote key={`quote-${index}`} className="message-quote">
              {renderInlineContent(block.content, `quote-${index}`)}
            </blockquote>
          );
        }

        return (
          <p key={`paragraph-${index}`} className="message-paragraph">
            {renderInlineContent(block.content, `paragraph-${index}`)}
          </p>
        );
      })}
    </div>
  );
}

function parseMarkdownBlocks(content: string): MarkdownBlock[] {
  const normalized = content.replace(/\r\n/g, "\n").trim();

  if (!normalized) {
    return [];
  }

  const lines = normalized.split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];

    if (!line.trim()) {
      index += 1;
      continue;
    }

    const headingMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      blocks.push({
        type: "heading",
        level: headingMatch[1].length,
        content: headingMatch[2].trim()
      });
      index += 1;
      continue;
    }

    const unorderedMatch = line.match(/^[-*]\s+(.*)$/);
    if (unorderedMatch) {
      const items: string[] = [];

      while (index < lines.length) {
        const nextMatch = lines[index].match(/^[-*]\s+(.*)$/);
        if (!nextMatch) break;
        items.push(nextMatch[1].trim());
        index += 1;
      }

      blocks.push({ type: "unordered-list", items });
      continue;
    }

    const orderedMatch = line.match(/^\d+\.\s+(.*)$/);
    if (orderedMatch) {
      const items: string[] = [];

      while (index < lines.length) {
        const nextMatch = lines[index].match(/^\d+\.\s+(.*)$/);
        if (!nextMatch) break;
        items.push(nextMatch[1].trim());
        index += 1;
      }

      blocks.push({ type: "ordered-list", items });
      continue;
    }

    const quoteMatch = line.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      const quoteLines: string[] = [];

      while (index < lines.length) {
        const nextMatch = lines[index].match(/^>\s?(.*)$/);
        if (!nextMatch) break;
        quoteLines.push(nextMatch[1]);
        index += 1;
      }

      blocks.push({
        type: "blockquote",
        content: quoteLines.join("\n").trim()
      });
      continue;
    }

    const paragraphLines: string[] = [];

    while (index < lines.length) {
      const nextLine = lines[index];
      if (!nextLine.trim()) break;
      if (/^(#{1,6})\s+/.test(nextLine)) break;
      if (/^[-*]\s+/.test(nextLine)) break;
      if (/^\d+\.\s+/.test(nextLine)) break;
      if (/^>\s?/.test(nextLine)) break;

      paragraphLines.push(nextLine.trimEnd());
      index += 1;
    }

    blocks.push({
      type: "paragraph",
      content: paragraphLines.join("\n").trim()
    });
  }

  return blocks;
}

function getHeadingTag(level: number) {
  if (level <= 1) return "h1";
  if (level === 2) return "h2";
  if (level === 3) return "h3";
  return "h4";
}

function renderInlineContent(content: string, keyPrefix: string) {
  const tokenPattern = /(`[^`\n]+`|\*\*[^*][\s\S]*?\*\*|\*[^*\n][\s\S]*?\*)/g;
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenPattern.exec(content)) !== null) {
    if (match.index > cursor) {
      pushTextWithLineBreaks(nodes, content.slice(cursor, match.index), `${keyPrefix}-text-${cursor}`);
    }

    const token = match[0];
    if (token.startsWith("`")) {
      nodes.push(
        <code key={`${keyPrefix}-code-${match.index}`} className="message-inline-code">
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("**")) {
      nodes.push(
        <strong key={`${keyPrefix}-strong-${match.index}`}>
          {token.slice(2, -2)}
        </strong>
      );
    } else {
      nodes.push(
        <em key={`${keyPrefix}-em-${match.index}`}>
          {token.slice(1, -1)}
        </em>
      );
    }

    cursor = match.index + token.length;
  }

  if (cursor < content.length) {
    pushTextWithLineBreaks(nodes, content.slice(cursor), `${keyPrefix}-tail-${cursor}`);
  }

  return nodes.length > 0 ? nodes : content;
}

function pushTextWithLineBreaks(nodes: ReactNode[], text: string, keyPrefix: string) {
  const segments = text.split("\n");

  segments.forEach((segment, index) => {
    if (segment) {
      nodes.push(
        <Fragment key={`${keyPrefix}-${index}`}>
          {segment}
        </Fragment>
      );
    }

    if (index < segments.length - 1) {
      nodes.push(<br key={`${keyPrefix}-br-${index}`} />);
    }
  });
}

function normalizeLanguage(language: string) {
  const normalized = language.trim().toLowerCase();

  if (normalized === "ts") return "typescript";
  if (normalized === "js") return "javascript";
  if (normalized === "prisma") return "prisma";
  if (normalized === "json") return "json";

  return normalized || "text";
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  return (
    <figure className="code-block">
      <figcaption>
        <span>{language}</span>
      </figcaption>
      <pre>
        <code>{highlightCode(code, language)}</code>
      </pre>
    </figure>
  );
}

function highlightCode(code: string, language: string) {
  if (!["typescript", "javascript", "prisma", "json"].includes(language)) {
    return code;
  }

  const tokenPattern =
    /(\/\/.*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:const|let|var|function|return|async|await|try|catch|if|else|throw|new|import|from|export|type|interface|model|enum|datasource|generator|String|Int|Boolean|DateTime|Json)\b|\b(?:true|false|null|undefined)\b|\b\d+(?:\.\d+)?\b|[{}()[\].,:;])/g;
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenPattern.exec(code)) !== null) {
    if (match.index > cursor) {
      nodes.push(code.slice(cursor, match.index));
    }

    const token = match[0];
    nodes.push(
      <span key={`${match.index}-${token}`} className={`code-token ${getTokenClass(token)}`}>
        {token}
      </span>
    );
    cursor = match.index + token.length;
  }

  if (cursor < code.length) {
    nodes.push(code.slice(cursor));
  }

  return nodes;
}

function getTokenClass(token: string) {
  if (token.startsWith("//")) return "code-comment";
  if (token.startsWith("\"") || token.startsWith("'") || token.startsWith("`")) return "code-string";
  if (/^\d/.test(token)) return "code-number";
  if (/^(true|false|null|undefined)$/.test(token)) return "code-literal";
  if (/^[{}()[\].,:;]$/.test(token)) return "code-punctuation";
  return "code-keyword";
}
