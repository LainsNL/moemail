import { createDb } from "@/lib/db"
import { emailShares, emails } from "@/lib/schema"
import { eq, and } from "drizzle-orm"
import { NextResponse } from "next/server"
import { getUserId } from "@/lib/apiKey"

export const runtime = "edge"

// 更新分享链接权限或启用状态
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string; shareId: string }> }
) {
  const userId = await getUserId()
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { id: emailId, shareId } = await params
  const db = createDb()

  try {
    const email = await db.query.emails.findFirst({
      where: and(eq(emails.id, emailId), eq(emails.userId, userId))
    })

    if (!email) {
      return NextResponse.json({ error: "Email not found" }, { status: 404 })
    }

    const body = await request.json() as {
      enabled?: boolean
      allowSend?: boolean
      allowDelete?: boolean
    }

    const updateValues: Partial<{
      enabled: boolean
      allowSend: boolean
      allowDelete: boolean
    }> = {}

    if (typeof body.enabled === "boolean") {
      updateValues.enabled = body.enabled
    }
    if (typeof body.allowSend === "boolean") {
      updateValues.allowSend = body.allowSend
    }
    if (typeof body.allowDelete === "boolean") {
      updateValues.allowDelete = body.allowDelete
    }

    if (Object.keys(updateValues).length === 0) {
      return NextResponse.json({ error: "No valid fields to update" }, { status: 400 })
    }

    const [updated] = await db
      .update(emailShares)
      .set(updateValues)
      .where(and(eq(emailShares.id, shareId), eq(emailShares.emailId, emailId)))
      .returning()

    if (!updated) {
      return NextResponse.json({ error: "Share not found" }, { status: 404 })
    }

    return NextResponse.json(updated)
  } catch (error) {
    console.error("Failed to update email share:", error)
    return NextResponse.json(
      { error: "Failed to update share" },
      { status: 500 }
    )
  }
}

// 删除分享链接
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; shareId: string }> }
) {
  const userId = await getUserId()
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { id: emailId, shareId } = await params
  const db = createDb()

  try {
    // 验证邮箱所有权
    const email = await db.query.emails.findFirst({
      where: and(eq(emails.id, emailId), eq(emails.userId, userId))
    })

    if (!email) {
      return NextResponse.json({ error: "Email not found" }, { status: 404 })
    }

    // 删除分享记录
    await db.delete(emailShares).where(
      and(eq(emailShares.id, shareId), eq(emailShares.emailId, emailId))
    )

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Failed to delete email share:", error)
    return NextResponse.json(
      { error: "Failed to delete share" },
      { status: 500 }
    )
  }
}
