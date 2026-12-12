import { Env } from '../types'
import { drizzle } from 'drizzle-orm/d1'
import { messages, emails, webhooks, attachments, attachmentChunks } from '../app/lib/schema'
import { eq, sql } from 'drizzle-orm'
import PostalMime from 'postal-mime'
import { WEBHOOK_CONFIG } from '../app/config/webhook'
import { EmailMessage } from '../app/lib/webhook'
import {
  bytesToBase64,
  getAttachmentPolicy,
  saveMessageAttachments,
  type AttachmentToArchive,
} from '../app/lib/attachments'

interface ParsedAddressLike {
  address?: string
  group?: ParsedAddressLike[]
}

function extractAddress(entry?: ParsedAddressLike | null): string {
  if (!entry) return ""
  if (entry.address?.trim()) return entry.address.trim()
  if (Array.isArray(entry.group)) {
    const nested = entry.group.find((item) => item.address?.trim())
    if (nested?.address) return nested.address.trim()
  }
  return ""
}

/**
 * 解析入站邮件的真实发件/回复地址：
 * 优先取 MIME Reply-To，其次取 MIME From，最后才回退到 SMTP 信封 MAIL FROM，
 * 避免 Resend/SES 等代发服务的 bounces+ 退信地址误存为回复目标。
 */
export function resolveInboundSenderAddress(
  parsedMessage: {
    replyTo?: ParsedAddressLike[]
    from?: ParsedAddressLike | null
  },
  envelopeFrom: string
): string {
  const replyToAddr = Array.isArray(parsedMessage.replyTo)
    ? parsedMessage.replyTo.map(extractAddress).find(Boolean)
    : ""
  if (replyToAddr) return replyToAddr

  const headerFromAddr = extractAddress(parsedMessage.from)
  if (headerFromAddr) return headerFromAddr

  return envelopeFrom
}

const handleEmail = async (message: ForwardableEmailMessage, env: Env) => {
  const db = drizzle(env.DB, { schema: { messages, emails, webhooks, attachments, attachmentChunks } })

  const parsedMessage = await PostalMime.parse(message.raw)

  console.log("parsedMessage:", parsedMessage)

  try {
    const targetEmail = await db.query.emails.findFirst({
      where: eq(sql`LOWER(${emails.address})`, message.to.toLowerCase())
    })

    if (!targetEmail) {
      console.error(`Email not found: ${message.to}`)
      return
    }

    const savedMessage = await db.insert(messages).values({
      emailId: targetEmail.id,
      fromAddress: resolveInboundSenderAddress(parsedMessage, message.from),
      toAddress: targetEmail.address,
      subject: parsedMessage.subject || '(无主题)',
      content: parsedMessage.text || '',
      html: parsedMessage.html || '',
      type: 'received',
    }).returning().get()

    if (parsedMessage.attachments && parsedMessage.attachments.length > 0) {
      try {
        // 兼容未绑定 SITE_CONFIG 的老 Worker 配置，未绑定时回退默认策略
        const kv = (env as Partial<Env>).SITE_CONFIG
        const policy = await getAttachmentPolicy(kv)

        let storedTotalBytes = 0
        const items: AttachmentToArchive[] = parsedMessage.attachments.map((att, index) => {
          const bytes = att.content instanceof Uint8Array
            ? att.content
            : new Uint8Array(att.content)
          const size = bytes.byteLength
          const fallbackName = att.contentId
            ? `inline-${att.contentId.replace(/[<>]/g, "")}`
            : `attachment-${index + 1}`

          // 超过配置上限或关闭存档时跳过 Base64 编码以节省 Worker 内存
          const shouldEncode =
            policy.retentionMs !== 0 &&
            size > 0 &&
            size <= policy.maxStoredFileBytes &&
            storedTotalBytes + size <= policy.maxStoredTotalBytes

          if (shouldEncode) {
            storedTotalBytes += size
          }

          return {
            filename: att.filename || fallbackName,
            contentType: att.mimeType || "application/octet-stream",
            size,
            base64Content: shouldEncode ? bytesToBase64(bytes) : "",
          }
        })

        await saveMessageAttachments({
          db,
          messageId: savedMessage.id,
          items,
          policy,
          emailExpiresAt: targetEmail.expiresAt,
        })
      } catch (attachErr) {
        console.error('Failed to save email attachments:', attachErr)
      }
    }

    const webhook = await db.query.webhooks.findFirst({
      where: eq(webhooks.userId, targetEmail!.userId!)
    })

    if (webhook?.enabled) {
      try {
        await fetch(webhook.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Webhook-Event': WEBHOOK_CONFIG.EVENTS.NEW_MESSAGE
          },
          body: JSON.stringify({
            emailId: targetEmail.id,
            messageId: savedMessage.id,
            fromAddress: savedMessage.fromAddress,
            subject: savedMessage.subject,
            content: savedMessage.content,
            html: savedMessage.html,
            receivedAt: savedMessage.receivedAt.toISOString(),
            toAddress: targetEmail.address
          } as EmailMessage)
        })
      } catch (error) {
        console.error('Failed to send webhook:', error)
      }
    }

    console.log(`Email processed: ${parsedMessage.subject}`)
  } catch (error) {
    console.error('Failed to process email:', error)
  }
}

const worker = {
  async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
    await handleEmail(message, env)
  }
}

export default worker
