import { EventEmitter } from 'node:events'
import { processCapture, type ProcessDeps } from './process'

/** 串行处理队列：一次一条，启动时补偿未处理的捕获（§6.2）。 */
export class CaptureQueue extends EventEmitter {
  private pending: string[] = []
  private busy = false
  private current: string | null = null
  private failures = new Map<string, string>()

  constructor(private readonly deps: ProcessDeps) {
    super()
  }

  enqueue(captureId: string): void {
    if (this.pending.includes(captureId) || this.current === captureId) return
    this.pending.push(captureId)
    this.emit('status')
    void this.pump()
  }

  getStatus(): { pending: string[]; running: string | null; failed: { captureId: string; error: string }[] } {
    return {
      pending: [...this.pending],
      running: this.current,
      failed: [...this.failures].map(([captureId, error]) => ({ captureId, error })),
    }
  }

  clearFailure(captureId: string): void {
    this.failures.delete(captureId)
    this.emit('status')
  }

  private async pump(): Promise<void> {
    if (this.busy) return
    this.busy = true
    while (this.pending.length) {
      const id = this.pending.shift() as string
      this.current = id
      this.emit('processing', id)
      this.emit('status')
      try {
        const jobs = await processCapture(id, this.deps)
        if (jobs) {
          this.failures.delete(id)
          this.emit('done', { captureId: id, jobs })
        } else {
          this.emit('skipped', id)
        }
      } catch (error) {
        this.failures.set(id, String(error))
        this.emit('failed', { captureId: id, error: String(error) })
        this.deps.log?.(`处理 ${id} 失败：${String(error)}`)
      }
      this.current = null
      this.emit('status')
    }
    this.busy = false
  }
}
