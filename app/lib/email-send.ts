import { Db } from "./db"
import { messages } from "./schema"
import { checkSendPermission } from "./send-permissions"
import {
  ATTACHMENT_LIMITS,
  bytesToBase64,
  getAttachmentPolicy,
  saveMessageAttachments,
  type AttachmentToArchive,
} from "./attachments"
import {
  escapeHtml,
  formatOutgoingEmail,
  MAX_RECIPIENTS_PER_EMAIL,
  parseRecipientList,
  plainTextToHtml,
  stripHtmlToText,
  type EmailBodyFormat,
} from "./email-format"

export {
  escapeHtml,
  formatOutgoingEmail,
  MAX_RECIPIENTS_PER_EMAIL,
  parseRecipientList,
  plainTextToHtml,
  stripHtmlToText,
  type EmailBodyFormat,
}

export interface SendEmailPayload {
  to: string | string[]
  cc?: string | string[]
  bcc?: string | string[]
  subject: string
  content: string
  format?: EmailBodyFormat
  attachments?: AttachmentToArchive[]
}

function normalizeBodyFormat(raw?: string): EmailBodyFormat {
  if (raw === "html" || raw === "markdown") return raw
  return "text"
}

/**
 * 解析发件请求体，同时兼容 JSON 与 multipart/form-data（带文件上传）
 */
export async function parseSendEmailRequest(
  request: Request
): Promise<{ ok: true; payload: SendEmailPayload } | { ok: false; status: number; error: string }> {
  const contentType = request.headers.get("content-type") || ""

  if (contentType.includes("multipart/form-data")) {
    const formData = await request.formData()
    const to = String(formData.get("to") ?? "")
    const cc = String(formData.get("cc") ?? "")
    const bcc = String(formData.get("bcc") ?? "")
    const subject = String(formData.get("subject") ?? "")
    const content = String(formData.get("content") ?? "")
    const format = normalizeBodyFormat(String(formData.get("format") ?? "text"))

    const fileEntries = formData
      .getAll("files")
      .filter((item): item is File => typeof File !== "undefined" && item instanceof File && item.size >= 0)

    if (fileEntries.length > ATTACHMENT_LIMITS.MAX_SEND_COUNT) {
      return {
        ok: false,
        status: 400,
        error: `单封邮件最多添加 ${ATTACHMENT_LIMITS.MAX_SEND_COUNT} 个附件`,
      }
    }

    let totalBytes = 0
    const parsedAttachments: AttachmentToArchive[] = []
    for (const file of fileEntries) {
      totalBytes += file.size
      if (totalBytes > ATTACHMENT_LIMITS.MAX_SEND_TOTAL_BYTES) {
        return {
          ok: false,
          status: 400,
          error: `单封邮件附件总大小不能超过 ${Math.round(ATTACHMENT_LIMITS.MAX_SEND_TOTAL_BYTES / (1024 * 1024))} MB`,
        }
      }
      const buffer = await file.arrayBuffer()
      parsedAttachments.push({
        filename: file.name || "attachment",
        contentType: file.type || "application/octet-stream",
        size: file.size,
        base64Content: bytesToBase64(new Uint8Array(buffer)),
      })
    }

    return {
      ok: true,
      payload: {
        to,
        cc,
        bcc,
        subject,
        content,
        format,
        attachments: parsedAttachments,
      },
    }
  }

  const jsonBody = (await request.json()) as SendEmailPayload & {
    attachments?: Array<{
      filename?: string
      content?: string
      base64Content?: string
      contentType?: string
      content_type?: string
      size?: number
    }>
  }

  let parsedAttachments: AttachmentToArchive[] | undefined
  if (Array.isArray(jsonBody.attachments) && jsonBody.attachments.length > 0) {
    if (jsonBody.attachments.length > ATTACHMENT_LIMITS.MAX_SEND_COUNT) {
      return {
        ok: false,
        status: 400,
        error: `单封邮件最多添加 ${ATTACHMENT_LIMITS.MAX_SEND_COUNT} 个附件`,
      }
    }
    let totalBytes = 0
    parsedAttachments = []
    for (const item of jsonBody.attachments) {
      const b64 = item.base64Content || item.content || ""
      const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0
      const exactSize = Math.max(0, Math.floor((b64.length * 3) / 4) - padding)
      totalBytes += exactSize
      if (totalBytes > ATTACHMENT_LIMITS.MAX_SEND_TOTAL_BYTES) {
        return {
          ok: false,
          status: 400,
          error: `单封邮件附件总大小不能超过 ${Math.round(ATTACHMENT_LIMITS.MAX_SEND_TOTAL_BYTES / (1024 * 1024))} MB`,
        }
      }
      parsedAttachments.push({
        filename: item.filename || "attachment",
        contentType: item.contentType || item.content_type || "application/octet-stream",
        size: exactSize,
        base64Content: b64,
      })
    }
  }

  return {
    ok: true,
    payload: {
      to: jsonBody.to,
      cc: jsonBody.cc,
      bcc: jsonBody.bcc,
      subject: jsonBody.subject,
      content: jsonBody.content,
      format: jsonBody.format,
      attachments: parsedAttachments,
    },
  }
}

async function sendWithResend(params: {
  to: string[]
  cc?: string[]
  bcc?: string[]
  subject: string
  html: string
  text: string
  fromEmail: string
  apiKey: string
  attachments?: AttachmentToArchive[]
}) {
  const payload: Record<string, unknown> = {
    from: params.fromEmail,
    to: params.to,
    subject: params.subject,
    html: params.html,
    text: params.text,
  }

  if (params.cc && params.cc.length > 0) {
    payload.cc = params.cc
  }
  if (params.bcc && params.bcc.length > 0) {
    payload.bcc = params.bcc
  }

  if (params.attachments && params.attachments.length > 0) {
    payload.attachments = params.attachments.map((att) => ({
      filename: att.filename,
      content: att.base64Content,
      content_type: att.contentType,
    }))
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${params.apiKey}`,
    },
    body: JSON.stringify(payload),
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
  emailExpiresAt: Date
  ownerUserId: string
  payload: SendEmailPayload
}): Promise<{
  ok: boolean
  status: number
  error?: string
  remainingEmails?: number
}> {
  const { db, env, emailId, fromAddress, emailExpiresAt, ownerUserId, payload } = params
  const toParsed = parseRecipientList(payload.to)
  const ccParsed = parseRecipientList(payload.cc)
  const bccParsed = parseRecipientList(payload.bcc)
  const subject = payload.subject?.trim() || ""
  const content = payload.content || ""
  const format = normalizeBodyFormat(payload.format)

  if (toParsed.valid.length === 0 || !subject || !content.trim()) {
    if (toParsed.invalid.length > 0) {
      return {
        ok: false,
        status: 400,
        error: `收件人邮箱格式不正确: ${toParsed.invalid.join(", ")}`,
      }
    }
    return {
      ok: false,
      status: 400,
      error: "收件人、主题和内容都是必填项",
    }
  }

  const allInvalid = [...toParsed.invalid, ...ccParsed.invalid, ...bccParsed.invalid]
  if (allInvalid.length > 0) {
    return {
      ok: false,
      status: 400,
      error: `邮箱格式不正确: ${allInvalid.join(", ")}`,
    }
  }

  const totalRecipients = toParsed.valid.length + ccParsed.valid.length + bccParsed.valid.length
  if (totalRecipients > MAX_RECIPIENTS_PER_EMAIL) {
    return {
      ok: false,
      status: 400,
      error: `单封邮件最多同时发送给 ${MAX_RECIPIENTS_PER_EMAIL} 位收件人`,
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

  if (
    permissionResult.remainingEmails !== undefined &&
    totalRecipients > permissionResult.remainingEmails
  ) {
    return {
      ok: false,
      status: 403,
      error: `本次共 ${totalRecipients} 位收件人，超出今日剩余发件额度 (${permissionResult.remainingEmails})`,
    }
  }

  const [apiKey, attachmentPolicy] = await Promise.all([
    env.SITE_CONFIG.get("RESEND_API_KEY"),
    getAttachmentPolicy(env.SITE_CONFIG),
  ])

  if (!apiKey) {
    return {
      ok: false,
      status: 500,
      error: "Resend 发件服务未配置，请联系管理员",
    }
  }

  const { html, text } = formatOutgoingEmail(content, format)

  await sendWithResend({
    to: toParsed.valid,
    cc: ccParsed.valid,
    bcc: bccParsed.valid,
    subject,
    html,
    text,
    fromEmail: fromAddress,
    apiKey,
    attachments: payload.attachments,
  })

  const addressParts = [
    toParsed.valid.join(", "),
    ccParsed.valid.length > 0 ? `CC: ${ccParsed.valid.join(", ")}` : "",
    bccParsed.valid.length > 0 ? `BCC: ${bccParsed.valid.join(", ")}` : "",
  ].filter(Boolean)

  const [savedMessage] = await db
    .insert(messages)
    .values({
      emailId,
      fromAddress,
      toAddress: addressParts.join(" | "),
      subject,
      content: text,
      type: "sent",
      html,
    })
    .returning({ id: messages.id })

  if (savedMessage && payload.attachments && payload.attachments.length > 0) {
    try {
      await saveMessageAttachments({
        db,
        messageId: savedMessage.id,
        items: payload.attachments,
        policy: attachmentPolicy,
        emailExpiresAt,
      })
    } catch (attachErr) {
      // 邮件已通过 Resend 发出，附件归档失败仅记录日志不推翻发件成功状态
      console.error("Failed to archive outgoing attachments:", attachErr)
    }
  }

  // 按实际收件人个数同步扣减本次返回给前端的剩余额度
  const remainingEmails =
    permissionResult.remainingEmails !== undefined
      ? Math.max(0, permissionResult.remainingEmails - totalRecipients)
      : undefined

  return {
    ok: true,
    status: 200,
    remainingEmails,
  }
}
