import { NextResponse } from "next/server"
import { and, eq } from "drizzle-orm"
import { createDb } from "@/lib/db"
import { attachments, messageShares } from "@/lib/schema"
import { createAttachmentDownloadResponse } from "@/lib/attachment-download"

export const runtime = "edge"

// 通过单封邮件分享 token 下载附件
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string; attachmentId: string }> }
) {
  try {
    const { token, attachmentId } = await params
    const db = createDb()

    const share = await db.query.messageShares.findFirst({
      where: eq(messageShares.token, token),
    })

    if (!share) {
      return NextResponse.json(
        { error: "Share link not found or disabled" },
        { status: 404 }
      )
    }

    if (share.expiresAt && share.expiresAt < new Date()) {
      return NextResponse.json(
        { error: "Share link has expired" },
        { status: 410 }
      )
    }

    const attachment = await db.query.attachments.findFirst({
      where: and(
        eq(attachments.id, attachmentId),
        eq(attachments.messageId, share.messageId)
      ),
    })

    return await createAttachmentDownloadResponse(db, attachment)
  } catch (error) {
    console.error("Failed to download shared message attachment:", error)
    return NextResponse.json(
      { error: "Failed to download attachment" },
      { status: 500 }
    )
  }
}
