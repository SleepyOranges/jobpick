import type { JobRecord } from './schema'

export function dedupeNorm(value: string | null | undefined): string {
  return (value ?? '')
    .replace(/[\s\u00a0]+/g, '')
    .replace(/[（）()【】\[\]]/g, '')
    .replace(/(急聘|急招|招聘|诚聘|高薪)/g, '')
    .toLowerCase()
}

/** 去重键不含目录：同一岗位从两个目录各抓一次仍判重（§6.8）。 */
export function dedupeKey(job: Pick<JobRecord, 'company' | 'title' | 'city'>): string {
  return [dedupeNorm(job.company), dedupeNorm(job.title), dedupeNorm(job.city)].join('|')
}

export interface DuplicateHit {
  kind: 'url' | 'key'
  record: JobRecord
}

export function findDuplicate(
  records: readonly JobRecord[],
  job: Pick<JobRecord, 'id' | 'url' | 'company' | 'title' | 'city'>,
): DuplicateHit | null {
  const url = job.url?.trim()
  if (url) {
    const same = records.find((r) => r.id !== job.id && r.url === url)
    if (same) return { kind: 'url', record: same }
  }
  const key = dedupeKey(job)
  if (key.split('|').every((part) => part === '')) return null
  const same = records.find((r) => r.id !== job.id && dedupeKey(r) === key)
  return same ? { kind: 'key', record: same } : null
}
