import { describe, expect, it } from 'vitest'
import { skillNeedles, skillPattern, splitPoints } from '../lib/points'

/** 途牛那条记录里模型压成一行的 requirements（原文就是这个形状）。 */
const TUNIU = '1、计算机、软件工程等相关专业，全日制本科及以上学历；2、熟练掌握 HTML/CSS/JavaScript 及 Vue/React 等主流框架，能处理多端适配；3、精通 Node.js/Java/Python 等后端语言，熟悉 MySQL/MongoDB 等数据库操作及 SQL 优化；4、了解 Git、Docker、Kubernetes 及云服务，具备基础运维与持续集成能力；5、熟练应用 AI 工具提升交付效率；6、校招储备，有转正HC，实习时长4个月以上'

describe('splitPoints', () => {
  it('压成一行的「1、…；2、…」逐条切开', () => {
    const { points, numbered } = splitPoints(TUNIU)
    expect(numbered).toBe(true)
    expect(points).toHaveLength(6)
    expect(points[0]).toBe('计算机、软件工程等相关专业，全日制本科及以上学历')
    expect(points[1]).toBe('熟练掌握 HTML/CSS/JavaScript 及 Vue/React 等主流框架，能处理多端适配')
    expect(points[5]).toBe('校招储备，有转正HC，实习时长4个月以上')
  })

  it('本来就分行的第 2 步不会再被切碎', () => {
    const raw = '1、负责接口开发\n2、负责数据库设计\n3、负责性能调优'
    expect(splitPoints(raw).points).toEqual(['负责接口开发', '负责数据库设计', '负责性能调优'])
  })

  it('「（1）」「①」也算编号', () => {
    const raw = '（1）熟悉 Vue；（2）熟悉 React'
    expect(splitPoints(raw)).toEqual({ points: ['熟悉 Vue', '熟悉 React'], numbered: true })
    expect(splitPoints('①沟通 ②协作')).toEqual({ points: ['沟通', '协作'], numbered: true })
  })

  it('没有编号时按段落排，numbered 为 false', () => {
    const raw = '负责前端开发。\n\n参与需求评审，写技术方案。'
    expect(splitPoints(raw)).toEqual({ points: ['负责前端开发。', '参与需求评审，写技术方案。'], numbered: false })
  })

  it('不把版本号当编号', () => {
    const { points, numbered } = splitPoints('要求熟悉 Vue 3.14 版本')
    expect(numbered).toBe(false)
    expect(points).toEqual(['要求熟悉 Vue 3.14 版本'])
  })

  it('序号前的空格与句末多余空格都收拾掉', () => {
    const { points } = splitPoints('1、能处理多端适配 。 2、能写单元测试 。')
    expect(points).toEqual(['能处理多端适配。', '能写单元测试。'])
  })

  it('空串与 null 不炸', () => {
    expect(splitPoints('')).toEqual({ points: [], numbered: false })
    expect(splitPoints(null as unknown as string)).toEqual({ points: [], numbered: false })
  })
})

describe('skillNeedles', () => {
  it('整条保留，并按斜杠拆开', () => {
    const needles = skillNeedles(['HTML/CSS/JavaScript', 'Node.js'])
    expect(needles).toContain('HTML/CSS/JavaScript')
    expect(needles).toContain('JavaScript')
    expect(needles).toContain('Node.js')
  })

  it('带空格的中文技能不拆成半个词', () => {
    const needles = skillNeedles(['AI 工具'])
    expect(needles).toEqual(['AI 工具'])
  })

  it('去重并按长度倒序', () => {
    const needles = skillNeedles(['Vue', 'Vue', 'Vue/React', 'React'])
    expect(needles).toEqual(['Vue/React', 'React', 'Vue'])
  })
})

describe('skillPattern', () => {
  it('ASCII 词按词边界匹配，大小写不敏感', () => {
    expect('熟悉 Git 与 GitHub'.match(skillPattern('Git'))).toEqual(['Git'])
    expect('熟悉 git'.match(skillPattern('Git'))).toEqual(['git'])
  })

  it('中文按子串匹配', () => {
    expect('具备云服务运维能力'.match(skillPattern('云服务'))).toEqual(['云服务'])
  })

  it('特殊字符被转义', () => {
    expect('使用 C++ 开发'.match(skillPattern('C++'))).toEqual(['C++'])
  })
})
