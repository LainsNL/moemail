import { NextResponse } from "next/server"
import { and, eq } from "drizzle-orm"
import { attachments, messages } from "@/lib/schema"
import { validateEmailShareToken } from "@/lib/shared-data"
import { createAttachmentDownloadResponse } from "@/lib/attachment-download"

export const runtime = "edge"

// 通过邮箱分享 token 下载附件
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string; messageId: string; attachmentId: string }> }
) {
  try {
    const { token, messageId, attachmentId } = await params
    const validation = await validateEmailShareToken(token)
    if (!validation.ok) {
      return NextResponse.json(
        { error: validation.error },
        { status: validation.status }
      )
    }

    const { db, share, email } = validation
    const message = await db.query.messages.findFirst({
      where: and(eq(messages.id, messageId), eq(messages.emailId, email.id)),
    })

    if (!message) {
      return NextResponse.json({ error: "Message not found" }, { status: 404 })
    }

    if (message.type === "sent" && !share.allowSend) {
      return NextResponse.json(
        { error: "该分享链接未开启查看已发送邮件权限" },
        { status: 403 }
      )
    }

    const attachment = await db.query.attachments.findFirst({
      where: and(
        eq(attachments.id, attachmentId),
        eq(attachments.messageId, messageId)
      ),
    })

    return await createAttachmentDownloadResponse(db, attachment)
  } catch (error) {
    console.error("Failed to download shared attachment:", error)
    return NextResponse.json(
      { error: "Failed to download attachment" },
      { status: 500 }
    )
  }
}
