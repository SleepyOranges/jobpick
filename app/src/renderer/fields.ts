/**
 * 详情表单的字段定义（§4.2 顺序）。
 *
 * FIELDS 的顺序就是规格表格的顺序；FIELD_GROUPS 只是把同一批字段按设计稿
 * 分成四组（岗位信息 / 任职要求 / 职位描述 / 联系与投递），不新增字段。
 * evidence 与 confidence 不进入可编辑表单，由字段下方的灰字与右栏呈现。
 */

export type FieldType = 'text' | 'number' | 'date' | 'textarea' | 'tags' | 'url'

export type FormFieldKey =
  | 'company'
  | 'title'
  | 'jobType'
  | 'city'
  | 'district'
  | 'workplace'
  | 'salaryRaw'
  | 'experience'
  | 'education'
  | 'headcount'
  | 'publishDate'
  | 'deadline'
  | 'skills'
  | 'description'
  | 'requirements'
  | 'contact'
  | 'applyUrl'

export interface FieldDef {
  key: FormFieldKey
  label: string
  type: FieldType
  /** 两列网格里只占一列；短字段成对出现。 */
  half?: boolean
  placeholder?: string
}

export const FIELDS: readonly FieldDef[] = [
  { key: 'company', label: '公司', type: 'text', placeholder: '原文未提供' },
  { key: 'title', label: '岗位名称', type: 'text', placeholder: '原文未提供' },
  { key: 'jobType', label: '岗位类型', type: 'text', half: true, placeholder: '全职 / 实习 / 兼职' },
  { key: 'city', label: '城市', type: 'text', half: true },
  { key: 'district', label: '区域', type: 'text', half: true },
  { key: 'workplace', label: '工作地点', type: 'text', half: true },
  { key: 'salaryRaw', label: '薪资原文', type: 'text', placeholder: '例如 15-25K·14薪' },
  { key: 'experience', label: '经验要求', type: 'text', half: true },
  { key: 'education', label: '学历要求', type: 'text', half: true },
  { key: 'headcount', label: '招聘人数', type: 'number', half: true },
  { key: 'publishDate', label: '发布时间', type: 'date', half: true, placeholder: 'YYYY-MM-DD' },
  { key: 'deadline', label: '截止日期', type: 'date', placeholder: 'YYYY-MM-DD' },
  { key: 'skills', label: '技能标签', type: 'tags' },
  { key: 'description', label: '职位描述', type: 'textarea' },
  { key: 'requirements', label: '任职要求', type: 'textarea' },
  { key: 'contact', label: '联系方式', type: 'text' },
  { key: 'applyUrl', label: '投递地址', type: 'url' },
]

export interface FieldGroup {
  title: string
  fields: readonly FormFieldKey[]
}

export const FIELD_GROUPS: readonly FieldGroup[] = [
  {
    title: '岗位信息',
    fields: ['company', 'title', 'jobType', 'city', 'district', 'workplace', 'salaryRaw'],
  },
  {
    title: '任职要求',
    fields: ['experience', 'education', 'headcount', 'publishDate', 'deadline', 'skills', 'requirements'],
  },
  {
    title: '职位描述',
    fields: ['description'],
  },
  {
    title: '联系与投递',
    fields: ['contact', 'applyUrl'],
  },
]

export function fieldOf(key: FormFieldKey): FieldDef {
  const found = FIELDS.find((field) => field.key === key)
  if (!found) throw new Error(`未定义的字段：${key}`)
  return found
}
