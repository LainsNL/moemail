"use client"

import { create } from "zustand"
import { Role, ROLES } from "@/lib/permissions"
import { EMAIL_CONFIG } from "@/config"
import { ATTACHMENT_LIMITS } from "@/lib/attachments"
import { useEffect } from "react"

interface Config {
  defaultRole: Exclude<Role, typeof ROLES.EMPEROR>
  emailDomains: string
  emailDomainsArray: string[]
  adminContact: string
  maxEmails: number
  attachmentRetentionMs: number
  attachmentMaxFileBytes: number
  attachmentMaxTotalBytes: number
}

interface ConfigStore {
  config: Config | null
  loading: boolean
  error: string | null
  fetch: () => Promise<void>
}

const useConfigStore = create<ConfigStore>((set) => ({
  config: null,
  loading: false,
  error: null,
  fetch: async () => {
    try {
      set({ loading: true, error: null })
      const res = await fetch("/api/config")
      if (!res.ok) throw new Error("获取配置失败")
      const data = await res.json() as Config
      set({
        config: {
          defaultRole: data.defaultRole || ROLES.CIVILIAN,
          emailDomains: data.emailDomains || "",
          emailDomainsArray: data.emailDomains
            ? data.emailDomains.split(',').map((d) => d.trim()).filter(Boolean)
            : [],
          adminContact: data.adminContact || "",
          maxEmails: Number(data.maxEmails) || EMAIL_CONFIG.MAX_ACTIVE_EMAILS,
          attachmentRetentionMs:
            data.attachmentRetentionMs ?? ATTACHMENT_LIMITS.DEFAULT_RETENTION_MS,
          attachmentMaxFileBytes:
            data.attachmentMaxFileBytes ?? ATTACHMENT_LIMITS.DEFAULT_MAX_STORED_FILE_BYTES,
          attachmentMaxTotalBytes:
            data.attachmentMaxTotalBytes ?? ATTACHMENT_LIMITS.DEFAULT_MAX_STORED_TOTAL_BYTES,
        },
        loading: false
      })
    } catch (error) {
      set({ 
        error: error instanceof Error ? error.message : "获取配置失败",
        loading: false 
      })
    }
  }
}))

export function useConfig(enabled = true) {
  const store = useConfigStore()

  useEffect(() => {
    // 增加 !store.error 判断，避免接口异常时陷入死循环重请求
    if (enabled && !store.config && !store.loading && !store.error) {
      store.fetch()
    }
  }, [enabled, store.config, store.loading, store.error])

  return store
} 