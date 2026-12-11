import { NextResponse } from "next/server"
import { and, eq } from "drizzle-orm"
import { createDb } from "@/lib/db"
import { attachments, emails, messages } from "@/lib/schema"
import { getUserId } from "@/lib/apiKey"
import { createAttachmentDownloadResponse } from "@/lib/attachment-download"

export const runtime = "edge"

// 登录用户或 API Key 鉴权下载单封邮件附件
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; messageId: string; attachmentId: string }> }
) {
  try {
    const userId = await getUserId()
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { id, messageId, attachmentId } = await params
    const db = createDb()

    const email = await db.query.emails.findFirst({
      where: and(eq(emails.id, id), eq(emails.userId, userId)),
    })

    if (!email) {
      return NextResponse.json({ error: "无权限查看" }, { status: 403 })
    }

    const message = await db.query.messages.findFirst({
      where: and(eq(messages.id, messageId), eq(messages.emailId, id)),
    })

    if (!message) {
      return NextResponse.json({ error: "Message not found" }, { status: 404 })
    }

    const attachment = await db.query.attachments.findFirst({
      where: and(
        eq(attachments.id, attachmentId),
        eq(attachments.messageId, messageId)
      ),
    })

    return await createAttachmentDownloadResponse(db, attachment)
  } catch (error) {
    console.error("Failed to download attachment:", error)
    return NextResponse.json(
      { error: "Failed to download attachment" },
      { status: 500 }
    )
  }
}
