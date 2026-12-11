export type EmailBodyFormat = "text" | "markdown" | "html"

// 单封邮件允许的最大收件人总数（含 To / CC / BCC，低于 Resend 50 人上限并防止群发滥用）
export const MAX_RECIPIENTS_PER_EMAIL = 20

const EMAIL_ADDRESS_REGEX = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/

/**
 * 解析逗号/分号/空白分隔的收件人列表，去重并区分合法与非法地址
 */
export function parseRecipientList(input?: string | string[] | null): {
  valid: string[]
  invalid: string[]
} {
  if (!input) return { valid: [], invalid: [] }

  const rawParts = Array.isArray(input)
    ? input.flatMap((item) => String(item).split(/[,，;；\s]+/))
    : String(input).split(/[,，;；\s]+/)

  const seen = new Set<string>()
  const valid: string[] = []
  const invalid: string[] = []

  for (const part of rawParts) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const lower = trimmed.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)

    if (EMAIL_ADDRESS_REGEX.test(trimmed)) {
      valid.push(trimmed)
    } else {
      invalid.push(trimmed)
    }
  }

  return { valid, invalid }
}

/**
 * 从已存 messages.toAddress 文本中统计实际发送的收件人总数（至少计 1）
 */
export function countRecipientsInAddressField(toAddress?: string | null): number {
  if (!toAddress) return 1
  const matches = toAddress.match(/[^\s,;|()<>]+@[^\s,;|()<>]+/g)
  return matches && matches.length > 0 ? matches.length : 1
}

/**
 * 转义 HTML 特殊字符，避免纯文本中的尖括号等符号被解析或吞掉
 */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/**
 * 将纯文本换行精确转换为单次 <br />，不再叠加 pre-wrap 导致双倍空行
 */
export function plainTextToHtml(text: string): string {
  const escaped = escapeHtml(text)
    .replace(/ {2}/g, " &nbsp;")
    .replace(/\r?\n/g, "<br />")
  return `<div style="word-break: break-word; font-family: system-ui, -apple-system, sans-serif; line-height: 1.6;">${escaped}</div>`
}

/**
 * 校验链接协议，仅允许安全协议防止 javascript:/data: XSS
 */
function sanitizeHref(rawUrl: string): string | null {
  const trimmed = rawUrl.trim()
  if (/^(https?:\/\/|mailto:)/i.test(trimmed)) {
    return trimmed.replace(/"/g, "&quot;")
  }
  return null
}

/**
 * 渲染行内 Markdown 语法（先保护行内代码，再安全转义和替换样式）
 */
function renderInlineMarkdown(line: string): string {
  const codeTokens: string[] = []
  const withPlaceholders = line.replace(/`([^`]+)`/g, (_match, code: string) => {
    const idx = codeTokens.length
    codeTokens.push(
      `<code style="background: rgba(130, 109, 217, 0.14); padding: 1px 5px; border-radius: 4px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em;">${escapeHtml(code)}</code>`
    )
    return `\u0000CODE${idx}\u0000`
  })

  let out = escapeHtml(withPlaceholders)

  // [文字](链接)
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, url: string) => {
    const safeUrl = sanitizeHref(url)
    if (!safeUrl) return `${label} (${url})`
    return `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color: #2563eb; text-decoration: underline;">${label}</a>`
  })

  // 加粗 **...** 或 __...__
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
  out = out.replace(/(^|[^\w])__([^_]+)__(?=[^\w]|$)/g, "$1<strong>$2</strong>")
  // 删除线 ~~...~~
  out = out.replace(/~~([^~]+)~~/g, "<del>$1</del>")
  // 斜体 *...* 或 _..._
  out = out.replace(/\*([^*]+)\*/g, "<em>$1</em>")
  out = out.replace(/(^|[^\w])_([^_]+)_(?=[^\w]|$)/g, "$1<em>$2</em>")

  // 还原行内代码占位符
  out = out.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx: string) => codeTokens[Number(idx)] || "")

  return out
}

/**
 * 将 Markdown 转为兼容性良好的内联样式邮件 HTML（单个换行直接保留为 <br />）
 */
export function markdownToEmailHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n")
  const blocks: string[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]

    // 空行跳过（段落间距由块元素 margin 控制）
    if (!line.trim()) {
      i++
      continue
    }

    // 围栏代码块 ```
    if (line.trimStart().startsWith("```")) {
      const codeLines: string[] = []
      i++
      while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
        codeLines.push(lines[i])
        i++
      }
      if (i < lines.length) i++
      blocks.push(
        `<pre style="background: rgba(128, 128, 128, 0.12); padding: 12px; border-radius: 6px; overflow-x: auto; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; line-height: 1.5; margin: 0 0 12px 0;"><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`
      )
      continue
    }

    // 水平分割线 --- / ***
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      blocks.push(`<hr style="border: none; border-top: 1px solid rgba(128, 128, 128, 0.3); margin: 12px 0;" />`)
      i++
      continue
    }

    // 标题 # ~ ###
    const headingMatch = line.match(/^\s*(#{1,3})\s+(.+)$/)
    if (headingMatch) {
      const level = headingMatch[1].length
      const fontSize = level === 1 ? "20px" : level === 2 ? "17px" : "15px"
      blocks.push(
        `<h${level} style="font-size: ${fontSize}; font-weight: 700; margin: 0 0 10px 0; line-height: 1.4;">${renderInlineMarkdown(headingMatch[2])}</h${level}>`
      )
      i++
      continue
    }

    // 引用块 >
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = []
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(renderInlineMarkdown(lines[i].replace(/^\s*>\s?/, "")))
        i++
      }
      blocks.push(
        `<blockquote style="border-left: 3px solid #826dd9; margin: 0 0 12px 0; padding: 4px 12px; opacity: 0.85;">${quoteLines.join("<br />")}</blockquote>`
      )
      continue
    }

    // 无序列表 - / *
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(`<li style="margin: 2px 0;">${renderInlineMarkdown(lines[i].replace(/^\s*[-*]\s+/, ""))}</li>`)
        i++
      }
      blocks.push(`<ul style="margin: 0 0 12px 0; padding-left: 20px;">${items.join("")}</ul>`)
      continue
    }

    // 有序列表 1.
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li style="margin: 2px 0;">${renderInlineMarkdown(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`)
        i++
      }
      blocks.push(`<ol style="margin: 0 0 12px 0; padding-left: 20px;">${items.join("")}</ol>`)
      continue
    }

    // 普通段落：直到遇到空行或其他块级语法为止，组内单个换行保留为 <br />
    const paraLines: string[] = []
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trimStart().startsWith("```") &&
      !/^\s*([-*_])\1{2,}\s*$/.test(lines[i]) &&
      !/^\s*#{1,3}\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(renderInlineMarkdown(lines[i]))
      i++
    }
    blocks.push(`<p style="margin: 0 0 12px 0;">${paraLines.join("<br />")}</p>`)
  }

  return `<div style="word-break: break-word; font-family: system-ui, -apple-system, sans-serif; line-height: 1.6;">${blocks.join("")}</div>`
}

/**
 * 从 HTML 提取基础纯文本，用于邮件全文搜索与纯文本回退
 */
export function stripHtmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr|blockquote|pre)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

/**
 * 格式化发件正文为 html 与 text 双载荷
 */
export function formatOutgoingEmail(
  content: string,
  format: EmailBodyFormat = "text"
): { html: string; text: string } {
  if (format === "html") {
    return {
      html: content,
      text: stripHtmlToText(content),
    }
  }

  if (format === "markdown") {
    return {
      html: markdownToEmailHtml(content),
      text: content,
    }
  }

  return {
    html: plainTextToHtml(content),
    text: content,
  }
}
