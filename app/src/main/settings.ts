import { randomBytes } from 'node:crypto'
import { existsSync, renameSync, writeFileSync } from 'node:fs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { safeStorage } from 'electron'
import { SettingsSchema, type Settings } from '../../lib/schema'

export class SettingsStore {
  private settings: Settings = SettingsSchema.parse({})
  private apiKeyCache: string | null = null

  constructor(private readonly dir: string) {}

  private get file(): string {
    return join(this.dir, 'settings.json')
  }

  private get secretsFile(): string {
    return join(this.dir, 'secrets.bin')
  }

  load(): Settings {
    try {
      if (existsSync(this.file)) {
        this.settings = SettingsSchema.parse(JSON.parse(readFileSync(this.file, 'utf8')))
      }
    } catch {
      this.settings = SettingsSchema.parse({})
    }
    if (!this.settings.token) {
      // 首次启动随机生成配对密钥（§11）
      this.settings.token = randomBytes(16).toString('hex')
      this.save()
    }
    return this.settings
  }

  get(): Settings {
    return this.settings
  }

  update(patch: Partial<Settings>): Settings {
    this.settings = SettingsSchema.parse({ ...this.settings, ...patch })
    this.save()
    return this.settings
  }

  private save(): void {
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(this.settings, null, 2), 'utf8')
    renameSync(tmp, this.file)
  }

  getApiKey(): string {
    if (this.apiKeyCache !== null) return this.apiKeyCache
    try {
      if (!existsSync(this.secretsFile)) return ''
      const raw = readFileSync(this.secretsFile)
      this.apiKeyCache = safeStorage.isEncryptionAvailable()
        ? safeStorage.decryptString(raw)
        : raw.toString('utf8')
    } catch {
      this.apiKeyCache = ''
    }
    return this.apiKeyCache
  }

  setApiKey(key: string): void {
    this.apiKeyCache = key
    if (!key) {
      writeFileSync(this.secretsFile, '')
      return
    }
    // API Key 不进 settings.json（§9 第 10 条）
    const payload = safeStorage.isEncryptionAvailable()
      ? safeStorage.encryptString(key)
      : Buffer.from(key, 'utf8')
    writeFileSync(this.secretsFile, payload)
  }

  hasApiKey(): boolean {
    return !!this.getApiKey()
  }
}
