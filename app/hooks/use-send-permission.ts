"use client"

import { create } from "zustand"
import { useEffect } from "react"

interface SendPermissionResponse {
  canSend: boolean
  error?: string
  remainingEmails?: number
}

interface SendPermissionStore {
  canSend: boolean
  loading: boolean
  error: string | null
  remainingEmails: number | undefined
  initialized: boolean
  checkPermission: (force?: boolean) => Promise<void>
}

let pendingCheck: Promise<void> | null = null

const useSendPermissionStore = create<SendPermissionStore>((set, get) => ({
  canSend: false,
  loading: false,
  error: null,
  remainingEmails: undefined,
  initialized: false,
  checkPermission: async (force = false) => {
    if (!force && get().initialized) return
    if (pendingCheck) return pendingCheck

    pendingCheck = (async () => {
      set({ loading: true, error: null })
      try {
        const response = await fetch("/api/emails/send-permission")
        if (!response.ok) {
          throw new Error("权限检查失败")
        }

        const data = (await response.json()) as SendPermissionResponse
        set({
          canSend: data.canSend,
          remainingEmails: data.remainingEmails,
          error: !data.canSend && data.error ? data.error : null,
          initialized: true,
        })
      } catch (err) {
        set({
          canSend: false,
          error: err instanceof Error ? err.message : "权限检查失败",
          initialized: true,
        })
      } finally {
        set({ loading: false })
        pendingCheck = null
      }
    })()

    return pendingCheck
  },
}))

/**
 * 全局共享发件权限检查 Hook，避免同屏多个组件重复请求后端
 */
export function useSendPermission() {
  const store = useSendPermissionStore()

  useEffect(() => {
    if (!store.initialized && !store.loading) {
      store.checkPermission()
    }
  }, [store.initialized, store.loading])

  return {
    canSend: store.canSend,
    loading: store.loading,
    error: store.error,
    remainingEmails: store.remainingEmails,
    checkPermission: () => store.checkPermission(true),
  }
}
