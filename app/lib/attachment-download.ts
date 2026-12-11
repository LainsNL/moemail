import { NextResponse } from "next/server"
import type { DrizzleD1Database } from "drizzle-orm/d1"
import {
  base64ToBytes,
  buildContentDisposition,
  listAttachmentChunks,
} from "./attachments"

export interface AttachmentRecord {
  id: string
  filename: string
  contentType: string
  size: number
  content: string | null
  stored: boolean
  expiresAt: Date | null
}

/**
 * 统一校验附件存储状态与有效期，并优先流式拼接分片构造强制下载响应
 */
export async function createAttachmentDownloadResponse(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: DrizzleD1Database<any>,
  attachment: AttachmentRecord | undefined | null
) {
  if (!attachment) {
    return NextResponse.json({ error: "Attachment not found" }, { status: 404 })
  }

  if (attachment.expiresAt && attachment.expiresAt < new Date()) {
    return NextResponse.json({ error: "附件已过期" }, { status: 410 })
  }

  if (!attachment.stored) {
    return NextResponse.json(
      { error: "该附件未存档或内容已被清理" },
      { status: 404 }
    )
  }

  const headers: Record<string, string> = {
    "Content-Type": attachment.contentType || "application/octet-stream",
    "Content-Disposition": buildContentDisposition(attachment.filename),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
  }

  const chunks = await listAttachmentChunks(db, attachment.id)
  if (chunks.length > 0) {
    if (attachment.size > 0) {
      headers["Content-Length"] = String(attachment.size)
    }

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        try {
          for (const chunk of chunks) {
            controller.enqueue(base64ToBytes(chunk))
          }
          controller.close()
        } catch (err) {
          controller.error(err)
        }
      },
    })

    return new NextResponse(stream, { status: 200, headers })
  }

  // 兼容旧版单行存储字段
  if (attachment.content) {
    const bytes = base64ToBytes(attachment.content)
    headers["Content-Length"] = String(bytes.byteLength)
    return new NextResponse(new Uint8Array(bytes).buffer, { status: 200, headers })
  }

  return NextResponse.json(
    { error: "该附件未存档或内容已被清理" },
    { status: 404 }
  )
}
