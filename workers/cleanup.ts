interface Env {
  DB: D1Database
}

const CLEANUP_CONFIG = {
  // Whether to delete expired emails
  DELETE_EXPIRED_EMAILS: true,
  
  // Batch processing size
  BATCH_SIZE: 100,
} as const 

const main = {
  async scheduled(_: ScheduledEvent, env: Env) {
    const now = Date.now()

    try {
      if (!CLEANUP_CONFIG.DELETE_EXPIRED_EMAILS) {
        console.log('Expired email deletion is disabled')
        return
      }

      const result = await env.DB
        .prepare(`
          DELETE FROM email 
          WHERE expires_at < ?
          LIMIT ?
        `)
        .bind(now, CLEANUP_CONFIG.BATCH_SIZE)
        .run()

      if (result.success) {
        console.log(`Deleted ${result?.meta?.changes ?? 0} expired emails and their associated messages`)
      } else {
        console.error('Failed to delete expired emails')
      }

      // 先删除已过期附件对应的分片数据，再把主表状态标记为已清理
      const chunkResult = await env.DB
        .prepare(`
          DELETE FROM attachment_chunk
          WHERE attachment_id IN (
            SELECT id FROM attachment
            WHERE stored = 1 AND expires_at IS NOT NULL AND expires_at < ?
            LIMIT ?
          )
        `)
        .bind(now, CLEANUP_CONFIG.BATCH_SIZE)
        .run()

      if (chunkResult.success) {
        console.log(`Deleted ${chunkResult?.meta?.changes ?? 0} expired attachment chunks`)
      } else {
        console.error('Failed to delete expired attachment chunks')
      }

      const attachResult = await env.DB
        .prepare(`
          UPDATE attachment
          SET content = NULL, stored = 0
          WHERE id IN (
            SELECT id FROM attachment
            WHERE stored = 1
              AND expires_at IS NOT NULL
              AND expires_at < ?
              AND NOT EXISTS (
                SELECT 1 FROM attachment_chunk
                WHERE attachment_chunk.attachment_id = attachment.id
              )
            LIMIT ?
          )
        `)
        .bind(now, CLEANUP_CONFIG.BATCH_SIZE)
        .run()

      if (attachResult.success) {
        console.log(`Purged ${attachResult?.meta?.changes ?? 0} expired attachment contents`)
      } else {
        console.error('Failed to purge expired attachment contents')
      }
    } catch (error) {
      console.error('Failed to cleanup:', error)
      throw error
    }
  }
}

export default main
