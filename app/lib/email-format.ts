export type EmailBodyFormat = "text" | "html"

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
 * 将纯文本换行自动转换为 HTML <br />，同时保留空白字符排版
 */
export function plainTextToHtml(text: string): string {
  const escaped = escapeHtml(text).replace(/\r?\n/g, "<br />\n")
  return `<div style="white-space: pre-wrap; word-break: break-word; font-family: system-ui, -apple-system, sans-serif;">${escaped}</div>`
}

/**
 * 从 HTML 提取基础纯文本，用于邮件全文搜索与纯文本回退
 */
export function stripHtmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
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

  return {
    html: plainTextToHtml(content),
    text: content,
  }
}
