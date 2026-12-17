import { createHash } from 'node:crypto'
import { buildMatchInput, parseMatchOutput, type MatchAnalysis, type MatchJobInput } from '../../lib/match'
import { chatJsonOnce, retryOnce, type LlmConfig } from './llm'

/**
 * 匹配评估的提示词：模拟这家公司的招聘 HR 做简历初筛。
 *
 * 关键是把「技术栈逐项打勾」换成 HR 的真实顺序（硬性门槛 → 相关性 → 成果 → 竞争力 →
 * 稳定性与简历质量），并要求给出可以转给用人经理的综合评定，而不是只给一个分数。
 */
export const MATCH_PROMPT = `你是这家公司的招聘 HR，负责这个岗位的简历初筛，熟悉用人经理的筛选标准。输入是一份候选人简历和一条招聘岗位，输出严格 JSON：一份可以直接转给用人经理的综合评定。

按 HR 初筛的真实顺序读，不要按技术栈清单逐项打勾：
1. 硬性门槛先过：学历 / 专业 / 届别（在读还是已毕业）、到岗时间与可实习时长、每周天数、工作城市、语言或证书等岗位写死的条件。有一条明确不满足，通常就是筛掉，不要让技术亮点抵消它，但要在 checks 里点名是哪一条。
2. 再看经历相关性：简历里有没有和岗位职责同类的事情，做了多久、做到多深，能不能来了就上手。
3. 看成果是否可信：HR 和面试官都盯有没有可验证的产出与数字（覆盖率、耗时、QPS、人数、金额、排名）。只有「负责 / 参与 / 熟悉」而没有结果的，算「经历真实但缺量化」，不要把过程词当成果。
4. 看竞争力：同样投这个岗位的人里，他的稀缺性在哪（对口实习、大厂经历、竞赛、开源、论文、证书）。没有就明说没有，不要硬凑。
5. 看稳定性与动机：求职意向与岗位是否一致（方向、城市、时长），有没有短期跳槽、空窗、自相矛盾的表述，期望薪资是否明显超出岗位区间。
6. 看简历能不能读：结构是否清楚、岗位的关键要求有没有写全（很多简历根本不写可实习时长、到岗时间、所在城市）、有没有空话套话或错别字。HR 六秒钟扫一遍，抓不到关键词就不会往下看。

只依据简历写出来的事实判断，不要替候选人补全没写的经历；简历没写的硬性条件一律标 unknown，不要猜。

评分（五维，合计 100；不要自己编总分，代码会按维度加总）：
- screening（上限 25）硬性门槛：全满足 25；只差可澄清的信息（如没写实习时长）给 15~20；有一条明确不符给 5~10。
- relevance（上限 30）经历相关性：同类岗位做过且能上手 25~30；相关但方向偏 15~24；几乎不相关 0~14。
- evidence（上限 20）成果与量化：每条经历都有数字与结果 17~20；有结果但缺数字 10~16；全是职责描述 0~9。
- competitiveness（上限 15）竞争力：有对口大厂 / 竞赛 / 开源等硬加分 12~15；有相关实习但无稀缺性 7~11；无亮点 0~6。
- presentation（上限 10）简历质量与动机：结构清晰、关键词对齐、意向明确 9~10；信息缺项或表述空泛 5~8；与岗位方向矛盾 0~4。

综合结论：
- recommendation 只能是 strong / yes / maybe / no，分别对应分数 ≥80 / 65~79 / 50~64 / <50，两者必须一致。
- verdict 一句话（不超过 30 字），给 HR 看完简历后的直接判断。
- hrComment 2~3 句，像 HR 写进内部系统的评语：先给结论，再说最关键的一条理由和一条风险。不要复述 verdict 的原话，不要写「建议候选人考虑」这类空话。

逐条核对 checks：4~6 条，label 用岗位原话里的条件（如「本科及以上」「每周到岗 4 天」「杭州」），status 只能是 pass / fail / unknown，note 写简历里的依据，没写就写「简历未写」。

亮点 highlights：2~4 条，每条一句，必须能指回简历里的具体事实（哪段经历、哪个数字）。
短板 gaps：2~4 条，写成「岗位要 X，简历只有 Y」。
风险 risks：2~4 条，只写 HR 真会在意的：稳定性、动机、地域、薪资期望、信息缺失、表述与事实冲突。没有风险就给 []，不要凑。

修改建议 suggestions：4~6 条，按 priority 从重到轻排，priority 只能是：
- must：不改就会被筛（硬性信息没写、关键词缺失、成果没有数字）
- should：改了明显加分（顺序重排、删空话、补一段对口经历）
- nice：锦上添花（加分项、版式细节）
每条必须有 target（改简历的哪一段，如「教育经历」「实习经历 · 第一段」「技能栏」）、action（加什么、删什么、怎么排，并指明对应岗位原文的哪条要求）、example（一句可直接粘贴的改写，基于简历已有事实，不许编造公司、经历或数字；实在给不出就填空字符串）。

输出结构（值换成真实的；数组没有内容就给 []）：
{"verdict":"实习经历对口，硬性信息缺到岗时间","recommendation":"yes","hrComment":"测试开发实习与岗位职责基本重合，接口自动化那段有量化结果，用人经理会愿意聊。但简历没写可实习时长和到岗时间，这类信息缺失在初筛时会被先放到待定。","dimensions":[{"key":"screening","label":"硬性门槛","score":18,"note":"本科在读、专业对口；未写可实习时长与到岗时间"},{"key":"relevance","label":"经历相关性","score":26,"note":"接口与 UI 自动化都在岗位上用得到"},{"key":"evidence","label":"成果与量化","score":14,"note":"有覆盖率与耗时数字，项目段缺结果"},{"key":"competitiveness","label":"竞争力","score":9,"note":"有一段对口实习，无大厂与竞赛"},{"key":"presentation","label":"简历质量与动机","score":7,"note":"结构清楚，但未写求职意向与所在城市"}],"checks":[{"label":"本科及以上","status":"pass","note":"杭州电子科技大学 本科在读"},{"label":"每周到岗 4 天","status":"unknown","note":"简历未写"},{"label":"杭州","status":"unknown","note":"简历未写所在城市"},{"label":"至少实习 3 个月","status":"unknown","note":"简历未写可实习时长"}],"matched":["Python","Pytest","接口自动化","SQL"],"missing":["Golang","性能测试"],"highlights":["用 Playwright 把回归时间从 4 小时压到 25 分钟，这个数字面试官会追问"],"gaps":["岗位要求 Golang，简历只有 Python / TypeScript","岗位要求性能测试，简历没有压测或调优记录"],"risks":["没写可实习时长与到岗时间，HR 判断不了能否满足 3 个月"],"suggestions":[{"priority":"must","target":"基本信息","action":"在姓名下面补所在城市、可实习时长、每周可到岗天数，对上岗位里「每周至少 4 天、至少 3 个月」的要求","example":"杭州 · 可实习 6 个月 · 每周 5 天到岗"},{"priority":"should","target":"实习经历 · 第一段","action":"把两条职责合并成一条，只留带数字的结果，删掉「参与」「负责」开头的描述","example":"用 Playwright 重写核心下单链路 120 条用例，回归时间由 4 小时缩短到 25 分钟"}]}

只输出一个 JSON 对象，不要解释文字，不要用代码块包起来。`

/** 输出预算：结论 + 五维 + 逐条核对 + 亮点/短板/风险 + 六条建议（带示例），2048 会被截断。 */
export const MATCH_MAX_TOKENS = 4096

/** 简历指纹：简历一改，旧结果就能在界面里标成「基于旧简历」。 */
export function resumeHash(text: string): string {
  const value = (text ?? '').trim()
  if (!value) return ''
  return createHash('sha1').update(value, 'utf8').digest('hex').slice(0, 12)
}

/** 调模型算一条岗位的匹配度；失败重试一次（换掉 JSON 模式）。 */
export async function callMatch(config: LlmConfig, job: MatchJobInput, resume: string): Promise<MatchAnalysis> {
  const user = buildMatchInput(job, resume)
  return retryOnce(async (plain) =>
    parseMatchOutput(await chatJsonOnce(config, MATCH_PROMPT, user, plain, MATCH_MAX_TOKENS)),
  )
}
