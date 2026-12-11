"use client"

import { useState, useEffect, useRef } from "react"
import { useTranslations } from "next-intl"
import { Copy, Inbox, Send } from "lucide-react"
import { BrandHeader } from "@/components/ui/brand-header"
import { FloatingLanguageSwitcher } from "@/components/layout/floating-language-switcher"
import { SharedMessageList, type SharedListMessage } from "@/components/emails/shared-message-list"
import { SharedMessageDetail } from "@/components/emails/shared-message-detail"
import { SendDialog } from "@/components/emails/send-dialog"
import { Tabs, SlidingTabsList, SlidingTabsTrigger } from "@/components/ui/tabs"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { useToast } from "@/components/ui/use-toast"
import { useCopy } from "@/hooks/use-copy"
import { EMAIL_CONFIG } from "@/config"
import type { AttachmentMeta, AttachmentStoragePolicy } from "@/lib/attachments"

interface Email {
  id: string
  address: string
  createdAt: Date
  expiresAt: Date
  permissions: {
    allowSend: boolean
    allowDelete: boolean
  }
  canSend: boolean
  sendDisabledReason?: string
  attachmentPolicy?: AttachmentStoragePolicy
}

interface Message {
  id: string
  from_address?: string
  to_address?: string
  subject: string
  received_at?: Date | number
  sent_at?: Date | number
}

interface MessageDetail extends Message {
  content?: string
  html?: string
  type?: "received" | "sent"
  attachments?: AttachmentMeta[]
}

interface SharedEmailPageClientProps {
  email: Email
  initialMessages: Message[]
  initialNextCursor: string | null
  initialTotal: number
  token: string
}

function toTimestamp(value?: Date | number): number | undefined {
  if (!value) return undefined
  if (typeof value === "number") return value
  const time = new Date(value).getTime()
  return isNaN(time) ? undefined : time
}

export function SharedEmailPageClient({
  email,
  initialMessages,
  initialNextCursor,
  initialTotal,
  token
}: SharedEmailPageClientProps) {
  const t = useTranslations("emails")
  const tShared = useTranslations("emails.shared")
  const tList = useTranslations("emails.list")
  const tCommon = useTranslations("common.actions")
  const { toast } = useToast()
  const { copyToClipboard } = useCopy()

  const { allowSend, allowDelete } = email.permissions
  const canActuallySend = allowSend && email.canSend

  const [activeTab, setActiveTab] = useState<"received" | "sent">("received")
  const [messages, setMessages] = useState<Message[]>(initialMessages)
  const [selectedMessage, setSelectedMessage] = useState<MessageDetail | null>(null)
  const [listLoading, setListLoading] = useState(false)
  const [messageLoading, setMessageLoading] = useState(false)
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor)
  const [loadingMore, setLoadingMore] = useState(false)
  const [total, setTotal] = useState(initialTotal)
  const [refreshing, setRefreshing] = useState(false)
  const [searchInput, setSearchInput] = useState("")
  const [searchQuery, setSearchQuery] = useState("")
  const [messageToDelete, setMessageToDelete] = useState<SharedListMessage | null>(null)
  const [replyOpen, setReplyOpen] = useState(false)
  const [replyDraft, setReplyDraft] = useState<{ to: string; subject: string; content: string }>({
    to: "",
    subject: "",
    content: "",
  })

  const pollTimeoutRef = useRef<Timer | null>(null)
  const messagesRef = useRef<Message[]>(initialMessages)
  const activeTabRef = useRef<"received" | "sent">(activeTab)
  const searchRef = useRef("")
  const isFetchingRef = useRef(false)
  const isInitialMountRef = useRef(true)

  useEffect(() => {
    messagesRef.current = messages
  }, [messages])

  useEffect(() => {
    activeTabRef.current = activeTab
  }, [activeTab])

  useEffect(() => {
    const timer = setTimeout(() => {
      const normalized = searchInput.trim()
      searchRef.current = normalized
      setSearchQuery(normalized)
    }, 300)
    return () => clearTimeout(timer)
  }, [searchInput])

  const fetchMessages = async (
    cursor?: string,
    tabOverride?: "received" | "sent",
    queryOverride?: string
  ) => {
    isFetchingRef.current = true
    try {
      if (cursor) {
        setLoadingMore(true)
      }

      const targetTab = tabOverride ?? activeTabRef.current
      const activeQuery = queryOverride !== undefined ? queryOverride : searchRef.current

      const url = new URL(`/api/shared/${token}/messages`, window.location.origin)
      if (targetTab === "sent") {
        url.searchParams.set("type", "sent")
      }
      if (cursor) {
        url.searchParams.set("cursor", cursor)
      }
      if (activeQuery) {
        url.searchParams.set("q", activeQuery)
      }

      const messagesResponse = await fetch(url)
      if (messagesResponse.ok) {
        const messagesData = await messagesResponse.json() as {
          messages: Message[]
          nextCursor: string | null
          total: number
        }

        if (!cursor) {
          const newMessages = messagesData.messages
          if (activeQuery || queryOverride !== undefined || tabOverride !== undefined) {
            setMessages(newMessages)
            setNextCursor(messagesData.nextCursor)
            setTotal(messagesData.total)
            return
          }

          const oldMessages = messagesRef.current
          const lastDuplicateIndex = newMessages.findIndex(
            newMsg => oldMessages.some(oldMsg => oldMsg.id === newMsg.id)
          )

          if (lastDuplicateIndex === -1) {
            setMessages(newMessages)
            setNextCursor(messagesData.nextCursor)
            setTotal(messagesData.total)
            return
          }
          const uniqueNewMessages = newMessages.slice(0, lastDuplicateIndex)
          setMessages([...uniqueNewMessages, ...oldMessages])
          setTotal(messagesData.total)
          return
        }

        setMessages(prev => [...prev, ...(messagesData.messages || [])])
        setNextCursor(messagesData.nextCursor)
        setTotal(messagesData.total)
      }
    } catch (err) {
      console.error("Failed to fetch messages:", err)
    } finally {
      isFetchingRef.current = false
      setListLoading(false)
      setLoadingMore(false)
      setRefreshing(false)
    }
  }

  const startPolling = () => {
    stopPolling()
    pollTimeoutRef.current = setInterval(() => {
      if (document.visibilityState === "visible" && !isFetchingRef.current) {
        fetchMessages()
      }
    }, EMAIL_CONFIG.POLL_INTERVAL)
  }

  const stopPolling = () => {
    if (pollTimeoutRef.current) {
      clearInterval(pollTimeoutRef.current)
      pollTimeoutRef.current = null
    }
  }

  const handleRefresh = async () => {
    setRefreshing(true)
    await fetchMessages(undefined, activeTabRef.current, searchRef.current)
  }

  useEffect(() => {
    startPolling()
    return () => {
      stopPolling()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  useEffect(() => {
    if (isInitialMountRef.current) {
      isInitialMountRef.current = false
      return
    }
    setListLoading(true)
    setNextCursor(null)
    fetchMessages(undefined, activeTab, searchQuery)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, searchQuery])

  const handleTabChange = (nextTab: string) => {
    setSelectedMessage(null)
    setActiveTab(nextTab as "received" | "sent")
  }

  const handleLoadMore = () => {
    if (nextCursor && !loadingMore) {
      fetchMessages(nextCursor, activeTabRef.current, searchRef.current)
    }
  }

  const fetchMessageDetail = async (messageId: string) => {
    try {
      setMessageLoading(true)

      const response = await fetch(`/api/shared/${token}/messages/${messageId}`)
      if (!response.ok) {
        throw new Error("Failed to load message")
      }

      const data = await response.json() as { message: MessageDetail }
      setSelectedMessage(data.message)
    } catch (err) {
      console.error("Failed to fetch message:", err)
    } finally {
      setMessageLoading(false)
    }
  }

  const handleDeleteMessage = async (target: SharedListMessage) => {
    try {
      const response = await fetch(`/api/shared/${token}/messages/${target.id}`, {
        method: "DELETE"
      })
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}))
        toast({
          title: tList("error"),
          description: (errData as { error?: string }).error || tList("deleteFailed"),
          variant: "destructive",
        })
        return
      }

      setMessages(prev => prev.filter(item => item.id !== target.id))
      setTotal(prev => Math.max(0, prev - 1))
      if (selectedMessage?.id === target.id) {
        setSelectedMessage(null)
      }
      toast({
        title: tList("success"),
        description: tList("deleteSuccess"),
      })
    } catch {
      toast({
        title: tList("error"),
        description: tList("deleteFailed"),
        variant: "destructive",
      })
    } finally {
      setMessageToDelete(null)
    }
  }

  const handleSendSuccess = async () => {
    if (activeTab === "sent") {
      await fetchMessages(undefined, "sent", searchRef.current)
    } else {
      setActiveTab("sent")
    }
  }

  const handleReply = (draft: { to: string; subject: string; content: string }) => {
    setReplyDraft(draft)
    setReplyOpen(true)
  }

  const normalizedMessages: SharedListMessage[] = messages.map(msg => ({
    ...msg,
    received_at: toTimestamp(msg.received_at),
    sent_at: toTimestamp(msg.sent_at),
  }))

  const normalizedSelectedMessage = selectedMessage
    ? {
        ...selectedMessage,
        received_at: toTimestamp(selectedMessage.received_at),
        sent_at: toTimestamp(selectedMessage.sent_at),
      }
    : null

  const listTranslations = {
    received: t("messages.received"),
    noMessages: t("messages.noMessages"),
    messageCount: t("messages.messageCount"),
    loading: t("messageView.loading"),
    loadingMore: t("messages.loadingMore"),
    searchPlaceholder: t("messages.searchPlaceholder"),
  }

  const detailTranslations = {
    messageContent: t("layout.messageContent"),
    selectMessage: t("layout.selectMessage"),
    loading: t("messageView.loading"),
    from: t("messageView.from"),
    to: t("messageView.to"),
    subject: t("messages.subject"),
    time: t("messageView.time"),
    htmlFormat: t("messageView.htmlFormat"),
    textFormat: t("messageView.textFormat"),
    reply: t("messageView.reply"),
  }

  const renderToolbarHeader = () => (
    <div className="p-2 border-b border-primary/20 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm font-semibold truncate">{email.address}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 shrink-0"
            onClick={() => copyToClipboard(email.address)}
          >
            <Copy className="h-3.5 w-3.5 text-primary" />
          </Button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-primary/10 text-primary">
            {allowSend || allowDelete ? tShared("fullAccessBadge") : tShared("readOnlyBadge")}
          </span>
          {allowSend && (
            <SendDialog
              emailId={email.id}
              fromAddress={email.address}
              sendEndpoint={`/api/shared/${token}/send`}
              disabled={!canActuallySend}
              attachmentPolicy={email.attachmentPolicy}
              onSendSuccess={handleSendSuccess}
            />
          )}
        </div>
      </div>

      {allowSend && !canActuallySend && email.sendDisabledReason && (
        <p className="text-xs text-amber-600 dark:text-amber-400">
          {email.sendDisabledReason}
        </p>
      )}

      {allowSend && (
        <Tabs value={activeTab} onValueChange={handleTabChange}>
          <SlidingTabsList>
            <SlidingTabsTrigger value="received">
              <Inbox className="h-4 w-4" />
              {t("messages.received")}
            </SlidingTabsTrigger>
            <SlidingTabsTrigger value="sent">
              <Send className="h-4 w-4" />
              {t("messages.sent")}
            </SlidingTabsTrigger>
          </SlidingTabsList>
        </Tabs>
      )}
    </div>
  )

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <div className="container mx-auto p-4 max-w-7xl">
        <BrandHeader
          title={email.address}
          subtitle={(() => {
            try {
              const expiresDate = new Date(email.expiresAt)
              if (isNaN(expiresDate.getTime())) return tShared("sharedMailbox")
              return expiresDate.getFullYear() === 9999
                ? tShared("permanent")
                : `${tShared("expiresAt")}: ${expiresDate.toLocaleDateString()} ${expiresDate.toLocaleTimeString()}`
            } catch {
              return tShared("sharedMailbox")
            }
          })()}
          ctaText={tShared("createOwnEmail")}
        />

        {/* 桌面端双栏布局 */}
        <div className="hidden lg:grid grid-cols-2 gap-4 h-[calc(100vh-280px)] mt-6">
          <div className="border-2 border-primary/20 bg-background rounded-lg overflow-hidden flex flex-col">
            {renderToolbarHeader()}
            <div className="flex-1 overflow-hidden">
              <SharedMessageList
                messages={normalizedMessages}
                selectedMessageId={selectedMessage?.id}
                onMessageSelect={fetchMessageDetail}
                onLoadMore={handleLoadMore}
                onRefresh={handleRefresh}
                onDeleteMessage={allowDelete ? setMessageToDelete : undefined}
                allowDelete={allowDelete}
                searchValue={searchInput}
                onSearchChange={setSearchInput}
                loading={listLoading}
                loadingMore={loadingMore}
                refreshing={refreshing}
                hasMore={!!nextCursor}
                total={total}
                t={listTranslations}
              />
            </div>
          </div>

          <div className="border-2 border-primary/20 bg-background rounded-lg overflow-hidden">
            <SharedMessageDetail
              message={normalizedSelectedMessage}
              loading={messageLoading}
              canReply={canActuallySend}
              onReply={handleReply}
              getAttachmentUrl={(messageId, attachmentId) =>
                `/api/shared/${token}/messages/${messageId}/attachments/${attachmentId}`
              }
              t={detailTranslations}
            />
          </div>
        </div>

        {/* 移动端单栏布局 */}
        <div className="lg:hidden h-[calc(100vh-260px)] mt-6">
          <div className="border-2 border-primary/20 bg-background rounded-lg overflow-hidden h-full flex flex-col">
            {!selectedMessage ? (
              <>
                {renderToolbarHeader()}
                <div className="flex-1 overflow-hidden">
                  <SharedMessageList
                    messages={normalizedMessages}
                    selectedMessageId={null}
                    onMessageSelect={fetchMessageDetail}
                    onLoadMore={handleLoadMore}
                    onRefresh={handleRefresh}
                    onDeleteMessage={allowDelete ? setMessageToDelete : undefined}
                    allowDelete={allowDelete}
                    searchValue={searchInput}
                    onSearchChange={setSearchInput}
                    loading={listLoading}
                    loadingMore={loadingMore}
                    refreshing={refreshing}
                    hasMore={!!nextCursor}
                    total={total}
                    t={listTranslations}
                  />
                </div>
              </>
            ) : (
              <>
                <div className="p-2 border-b-2 border-primary/20 flex items-center justify-between shrink-0">
                  <button
                    onClick={() => setSelectedMessage(null)}
                    className="text-sm text-primary"
                  >
                    {t("layout.backToMessageList")}
                  </button>
                  <span className="text-sm font-medium">{t("layout.messageContent")}</span>
                </div>
                <div className="flex-1 overflow-auto">
                  <SharedMessageDetail
                    message={normalizedSelectedMessage}
                    loading={messageLoading}
                    canReply={canActuallySend}
                    onReply={handleReply}
                    getAttachmentUrl={(messageId, attachmentId) =>
                      `/api/shared/${token}/messages/${messageId}/attachments/${attachmentId}`
                    }
                    t={detailTranslations}
                  />
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {canActuallySend && (
        <SendDialog
          emailId={email.id}
          fromAddress={email.address}
          sendEndpoint={`/api/shared/${token}/send`}
          open={replyOpen}
          onOpenChange={setReplyOpen}
          initialTo={replyDraft.to}
          initialSubject={replyDraft.subject}
          initialContent={replyDraft.content}
          attachmentPolicy={email.attachmentPolicy}
          hideTrigger
          onSendSuccess={handleSendSuccess}
        />
      )}

      <AlertDialog open={!!messageToDelete} onOpenChange={() => setMessageToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tList("deleteConfirm")}</AlertDialogTitle>
            <AlertDialogDescription>
              {tList("deleteDescription", { email: messageToDelete?.subject || "" })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tCommon("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive hover:bg-destructive/90"
              onClick={() => messageToDelete && handleDeleteMessage(messageToDelete)}
            >
              {tCommon("delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <FloatingLanguageSwitcher />
    </div>
  )
}
