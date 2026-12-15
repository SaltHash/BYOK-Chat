import test from 'node:test'
import assert from 'node:assert/strict'

test('a failed automatic backup stays retryable without rewriting last success', async () => {
  const previous = globalThis.localStorage
  const values = new Map()
  globalThis.localStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, String(value)) },
    removeItem: (key) => { values.delete(key) },
    key: (i) => [...values.keys()][i] ?? null,
    get length() { return values.size },
  }
  try {
    const lb = await import('./localBackup.ts')
    lb.setAutoBackup(true)
    localStorage.setItem(lb.BACKUP_LAST_KEY, '1000')
    localStorage.setItem(lb.BACKUP_ATTEMPT_KEY, '5000')
    localStorage.setItem(lb.BACKUP_FAIL_KEY, JSON.stringify({ at: 5000, error: 'disk full' }))
    assert.equal(lb.getLastBackup(), 1000)
    assert.equal(lb.getLastBackupAttempt(), 5000)
    assert.deepEqual(lb.getLastBackupError(), { at: 5000, error: 'disk full' })
    assert.equal(lb.backupIsDue(5000 + lb.BACKUP_RETRY_MS - 1), false)
    assert.equal(lb.backupIsDue(5000 + lb.BACKUP_RETRY_MS), true)
    // A failed attempt retries soon; a fresh day still waits the full interval.
    localStorage.removeItem(lb.BACKUP_FAIL_KEY)
    assert.equal(lb.getLastBackupError(), null)
    assert.equal(lb.backupIsDue(5000 + lb.BACKUP_RETRY_MS), false)
    assert.equal(lb.backupIsDue(5000 + lb.BACKUP_INTERVAL_MS), true)
    lb.setAutoBackup(false)
    assert.equal(lb.backupIsDue(5000 + lb.BACKUP_INTERVAL_MS * 2), false)
  } finally {
    globalThis.localStorage = previous
  }
})
