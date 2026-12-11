import { Db } from "./db"
import { messages } from "./schema"
import { checkSendPermission } from "./send-permissions"

export type EmailBodyFormat = "text" | "html"

export interface SendEmailPayload {
  to: string
  subject: string
  content: string
  format?: EmailBodyFormat
}

const EMAIL_ADDRESS_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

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

async function sendWithResend(params: {
  to: string
  subject: string
  html: string
  text: string
  fromEmail: string
  apiKey: string
}) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${params.apiKey}`,
    },
    body: JSON.stringify({
      from: params.fromEmail,
      to: [params.to],
      subject: params.subject,
      html: params.html,
      text: params.text,
    }),
  })

  if (!response.ok) {
    const errorData = (await response.json().catch(() => ({}))) as { message?: string }
    console.error("Resend API error:", errorData)
    throw new Error(errorData.message || "Resend发送失败，请稍后重试")
  }
}

/**
 * 统一的邮箱发信核心逻辑，供主控制台与全功能分享页共同调用
 */
export async function sendEmailFromMailbox(params: {
  db: Db
  env: CloudflareEnv
  emailId: string
  fromAddress: string
  ownerUserId: string
  payload: SendEmailPayload
}): Promise<{
  ok: boolean
  status: number
  error?: string
  remainingEmails?: number
}> {
  const { db, env, emailId, fromAddress, ownerUserId, payload } = params
  const to = payload.to?.trim() || ""
  const subject = payload.subject?.trim() || ""
  const content = payload.content || ""
  const format: EmailBodyFormat = payload.format === "html" ? "html" : "text"

  if (!to || !subject || !content.trim()) {
    return {
      ok: false,
      status: 400,
      error: "收件人、主题和内容都是必填项",
    }
  }

  if (!EMAIL_ADDRESS_REGEX.test(to)) {
    return {
      ok: false,
      status: 400,
      error: "收件人邮箱格式不正确",
    }
  }

  const permissionResult = await checkSendPermission(ownerUserId)
  if (!permissionResult.canSend) {
    return {
      ok: false,
      status: 403,
      error: permissionResult.error || "没有发件权限",
    }
  }

  const apiKey = await env.SITE_CONFIG.get("RESEND_API_KEY")
  if (!apiKey) {
    return {
      ok: false,
      status: 500,
      error: "Resend 发件服务未配置，请联系管理员",
    }
  }

  const { html, text } = formatOutgoingEmail(content, format)

  await sendWithResend({
    to,
    subject,
    html,
    text,
    fromEmail: fromAddress,
    apiKey,
  })

  await db.insert(messages).values({
    emailId,
    fromAddress,
    toAddress: to,
    subject,
    content: text,
    type: "sent",
    html,
  })

  // 成功发送后同步扣减本次返回给前端的剩余额度
  const remainingEmails =
    permissionResult.remainingEmails !== undefined
      ? Math.max(0, permissionResult.remainingEmails - 1)
      : undefined

  return {
    ok: true,
    status: 200,
    remainingEmails,
  }
}
