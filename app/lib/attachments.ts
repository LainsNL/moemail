import { asc, eq } from "drizzle-orm"
import type { DrizzleD1Database } from "drizzle-orm/d1"
import { attachmentChunks, attachments } from "./schema"

export const ATTACHMENT_LIMITS = {
  // 单封发件最多附带文件数量
  MAX_SEND_COUNT: 5,
  // 单封发件原始文件总大小上限（4 MB，适配 Cloudflare Workers 免费版 10ms CPU 预算与 D1 默认总上限）
  MAX_SEND_TOTAL_BYTES: 4 * 1024 * 1024,
  // 默认存入 D1 的单个小附件原始大小上限（2 MB）
  DEFAULT_MAX_STORED_FILE_BYTES: 2 * 1024 * 1024,
  // 默认单封邮件在 D1 存档的小附件原始总大小上限（4 MB）
  DEFAULT_MAX_STORED_TOTAL_BYTES: 4 * 1024 * 1024,
  // 可配置存档上限的安全天花板（不超过单封发件总额 4 MB）
  MAX_CONFIGURABLE_STORED_BYTES: 4 * 1024 * 1024,
  // 每片 Base64 字符数（1,048,576 字符 = 768 KiB 原始字节，严格低于 D1 单行 2,000,000 bytes 限制且保证 4 的倍数对齐）
  CHUNK_BASE64_LENGTH: 1024 * 1024,
  // 默认附件保留时长：24 小时
  DEFAULT_RETENTION_MS: 24 * 60 * 60 * 1000,
} as const

// 合法的附件保留策略毫秒数（0=不存档，-1=跟随邮箱过期）
export const ATTACHMENT_RETENTION_VALUES = [
  0,
  3600000,
  86400000,
  259200000,
  604800000,
  -1,
] as const

export interface AttachmentMeta {
  id: string
  filename: string
  content_type: string
  size: number
  stored: boolean
  expires_at: number | null
}

export interface AttachmentStoragePolicy {
  retentionMs: number
  maxStoredFileBytes: number
  maxStoredTotalBytes: number
}

/**
 * 解析附件保留时长配置（单位毫秒），无效值时回退默认 24 小时
 */
export function parseAttachmentRetentionMs(raw?: string | number | null): number {
  if (raw === null || raw === undefined || raw === "") {
    return ATTACHMENT_LIMITS.DEFAULT_RETENTION_MS
  }
  const num = typeof raw === "number" ? raw : Number(raw)
  if (!Number.isFinite(num)) {
    return ATTACHMENT_LIMITS.DEFAULT_RETENTION_MS
  }
  if (num === -1 || num === 0) return num
  return num > 0 ? num : ATTACHMENT_LIMITS.DEFAULT_RETENTION_MS
}

/**
 * 解析并规范化存档大小限制（单位字节）
 */
export function normalizeStoredByteLimit(
  raw: string | number | null | undefined,
  fallback: number
): number {
  if (raw === null || raw === undefined || raw === "") {
    return fallback
  }
  const num = typeof raw === "number" ? raw : Number(raw)
  if (!Number.isFinite(num) || num < 0) {
    return fallback
  }
  return Math.min(Math.round(num), ATTACHMENT_LIMITS.MAX_CONFIGURABLE_STORED_BYTES)
}

/**
 * 读取全局小附件保留策略与容量上限（兼容未绑定 SITE_CONFIG 的场景）
 */
export async function getAttachmentPolicy(kv?: {
  get(key: string): Promise<string | null>
}): Promise<AttachmentStoragePolicy> {
  if (!kv) {
    return {
      retentionMs: ATTACHMENT_LIMITS.DEFAULT_RETENTION_MS,
      maxStoredFileBytes: ATTACHMENT_LIMITS.DEFAULT_MAX_STORED_FILE_BYTES,
      maxStoredTotalBytes: ATTACHMENT_LIMITS.DEFAULT_MAX_STORED_TOTAL_BYTES,
    }
  }

  const [retentionRaw, maxFileRaw, maxTotalRaw] = await Promise.all([
    kv.get("ATTACHMENT_RETENTION_MS"),
    kv.get("ATTACHMENT_MAX_FILE_BYTES"),
    kv.get("ATTACHMENT_MAX_TOTAL_BYTES"),
  ])

  const retentionMs = parseAttachmentRetentionMs(retentionRaw)
  const maxStoredFileBytes = normalizeStoredByteLimit(
    maxFileRaw,
    ATTACHMENT_LIMITS.DEFAULT_MAX_STORED_FILE_BYTES
  )
  const rawTotal = normalizeStoredByteLimit(
    maxTotalRaw,
    ATTACHMENT_LIMITS.DEFAULT_MAX_STORED_TOTAL_BYTES
  )
  const maxStoredTotalBytes = Math.max(maxStoredFileBytes, rawTotal)

  return {
    retentionMs,
    maxStoredFileBytes,
    maxStoredTotalBytes,
  }
}

/**
 * 计算单条附件记录的实际过期时间
 * 返回 null 表示跟随永久邮箱生命周期不提前单独过期
 */
export function computeAttachmentExpiresAt(
  retentionMs: number,
  emailExpiresAt: Date,
  now = Date.now()
): Date | null {
  if (retentionMs <= 0) {
    return emailExpiresAt.getFullYear() === 9999 ? null : emailExpiresAt
  }

  const targetMs = now + retentionMs
  const emailExpMs = emailExpiresAt.getTime()
  if (emailExpiresAt.getFullYear() !== 9999 && emailExpMs < targetMs) {
    return emailExpiresAt
  }
  return new Date(targetMs)
}

/**
 * 将二进制字节数组编码为 Base64 字符串（Edge/Node 下优先用原生 Buffer，降低 10ms CPU 超限风险）
 */
export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64")
  }
  const chunkSize = 8192
  let binary = ""
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}

/**
 * 将 Base64 字符串解码为二进制字节数组
 */
export function base64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(base64, "base64")
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  }
  const binary = atob(base64)
  const len = binary.length
  const bytes = new Uint8Array(len)
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

/**
 * 将 Base64 字符串按 4 的倍数边界拆分为安全分片（每片 <= 1 MiB 字符，对应 768 KiB 原数据）
 */
export function splitBase64IntoChunks(base64: string): string[] {
  const chunkSize = ATTACHMENT_LIMITS.CHUNK_BASE64_LENGTH
  if (!base64) return []
  const chunks: string[] = []
  for (let i = 0; i < base64.length; i += chunkSize) {
    chunks.push(base64.slice(i, i + chunkSize))
  }
  return chunks
}

/**
 * 格式化文件大小为人类可读字符串
 */
export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

/**
 * 构造安全的 Content-Disposition 下载响应头，避免中文文件名乱码与头注入
 */
export function buildContentDisposition(filename: string): string {
  const cleanName = filename.replace(/[\r\n"\\]/g, "_").trim() || "attachment"
  const asciiFallback = cleanName.replace(/[^\x20-\x7E]/g, "_") || "attachment"
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(cleanName)}`
}

export interface AttachmentToArchive {
  filename: string
  contentType: string
  size: number
  base64Content: string
}

/**
 * 将邮件附件元信息及分片正文写入 D1（按配置阈值控制存档，分片避免撞破 D1 单行 2 MB 限制）
 */
export async function saveMessageAttachments(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: DrizzleD1Database<any>
  messageId: string
  items: AttachmentToArchive[]
  policy: AttachmentStoragePolicy
  emailExpiresAt: Date
}) {
  const { db, messageId, items, policy, emailExpiresAt } = params
  if (!items.length) return

  const expiresAt = computeAttachmentExpiresAt(policy.retentionMs, emailExpiresAt)
  let storedTotalBytes = 0

  for (const item of items) {
    const canStore =
      policy.retentionMs !== 0 &&
      item.size > 0 &&
      item.size <= policy.maxStoredFileBytes &&
      storedTotalBytes + item.size <= policy.maxStoredTotalBytes

    if (canStore) {
      storedTotalBytes += item.size
    }

    const [savedAttachment] = await db
      .insert(attachments)
      .values({
        messageId,
        filename: item.filename || "attachment",
        contentType: item.contentType || "application/octet-stream",
        size: item.size,
        content: null,
        stored: canStore,
        expiresAt,
      })
      .returning({ id: attachments.id })

    if (canStore && savedAttachment && item.base64Content) {
      const chunks = splitBase64IntoChunks(item.base64Content)
      if (chunks.length === 1) {
        await db.insert(attachmentChunks).values({
          attachmentId: savedAttachment.id,
          chunkIndex: 0,
          content: chunks[0],
        })
      } else if (chunks.length > 1) {
        const queries = chunks.map((content, idx) =>
          db.insert(attachmentChunks).values({
            attachmentId: savedAttachment.id,
            chunkIndex: idx,
            content,
          })
        )
        await db.batch(queries as [typeof queries[0], ...typeof queries])
      }
    }
  }
}

/**
 * 仅查询邮件的附件元信息（不读取分片正文，避免拖慢读信接口）
 */
export async function listMessageAttachmentsMeta(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: DrizzleD1Database<any>,
  messageId: string
): Promise<AttachmentMeta[]> {
  const rows = await db
    .select({
      id: attachments.id,
      filename: attachments.filename,
      contentType: attachments.contentType,
      size: attachments.size,
      stored: attachments.stored,
      expiresAt: attachments.expiresAt,
    })
    .from(attachments)
    .where(eq(attachments.messageId, messageId))

  return rows.map((row) => ({
    id: row.id,
    filename: row.filename,
    content_type: row.contentType,
    size: row.size,
    stored: row.stored,
    expires_at: row.expiresAt ? row.expiresAt.getTime() : null,
  }))
}

/**
 * 读取指定附件的所有有序分片 Base64 内容
 */
export async function listAttachmentChunks(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: DrizzleD1Database<any>,
  attachmentId: string
): Promise<string[]> {
  const rows = await db
    .select({ content: attachmentChunks.content })
    .from(attachmentChunks)
    .where(eq(attachmentChunks.attachmentId, attachmentId))
    .orderBy(asc(attachmentChunks.chunkIndex))

  return rows.map((r) => r.content)
}
