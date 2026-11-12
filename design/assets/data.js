/* 演示数据：真实感的中文招聘岗位与采集记录 */

const STATUS = {
  new:       { label: '新采集' },
  applied:   { label: '已投递' },
  interview: { label: '面试中' },
  offer:     { label: '已录用' },
  rejected:  { label: '未通过' },
  archived:  { label: '已归档' },
};

const SALARY_DOMAIN_MAX = 60000;

/* 目录：两个目标岗位方向。未归类是 collectionId 为空，不是一条目录（规格 §4.3） */
const COLLECTIONS = [
  { id: 'col-frontend', name: '前端开发', order: 0 },
  { id: 'col-arch', name: '架构方向', order: 1 },
];

const COLLECTION_OF = {
  'j-04': 'col-arch',
  'j-17': 'col-arch',
  'j-18': 'col-arch',
  // 其余默认进「前端开发」，下面两条故意留在未归类，用来演示这个分桶
};

const UNCATEGORIZED_IDS = new Set(['j-12', 'j-19']);

/* 原文超出保留天数（180 天）后被清理的示例：字段与证据还在，正文读不到了 */
const EXPIRED_IDS = new Set(['j-10']);

const RAW_JOBS = [
  {
    id: 'j-01',
    company: '字节跳动',
    title: '高级前端工程师',
    city: '北京',
    district: '海淀区',
    salaryRaw: '25-40K·15薪',
    salaryMin: 25000, salaryMax: 40000, salaryMonths: 15,
    status: 'applied',
    source: 'BOSS直聘',
    sourceUrl: 'https://www.zhipin.com/job_detail/8f21c.html',
    capturedAt: '2025-03-11T14:20:00',
    experience: '3-5年',
    education: '本科',
    headcount: 2,
    jobType: '全职',
    skills: ['React', 'TypeScript', 'Node.js', '性能优化'],
    description: '负责字节跳动国际化业务 Web 端的功能开发与体验优化；与产品、设计、服务端协作推动需求落地；参与前端工程体系建设，沉淀可复用组件与工具；关注线上性能与稳定性。',
    requirements: '本科及以上学历，计算机相关专业，3 年以上前端开发经验；精通 React 与 TypeScript，熟悉现代前端工程化工具链；熟悉浏览器渲染原理与性能优化手段；英文读写良好者优先。',
    workplace: '北京市海淀区中关村大街 1 号',
    contact: 'careers@example.com',
    applyUrl: 'https://www.zhipin.com/job_detail/8f21c.html',
    publishDate: null,
    deadline: null,
    tags: ['内推', '出海业务'],
    notes: 'HR 说团队做国际化业务，二面约了下周三上午。准备一下 SSR 与性能指标的问题。',
    attachments: ['字节跳动-高级前端工程师-岗位说明.pdf'],
    confidence: { jobType: 'manual' },
    evidence: {
      skills: 'React 与 TypeScript',
      description: '负责字节跳动国际化业务 Web 端的功能开发与体验优化',
      requirements: '精通 React 与 TypeScript，熟悉现代前端工程化工具链',
    },
    truncated: false,
    origin: 'extension',
    captureId: '6b0c2e6e-4a3f-4c19-9d1e-7a2b5c8f0d21',
    raw: `高级前端工程师
字节跳动 · 北京·海淀区 · 3-5年 · 本科
25-40K·15薪
招聘人数：2 人

职位描述
1. 负责字节跳动国际化业务 Web 端的功能开发与体验优化；
2. 与产品、设计、服务端协作，推动需求高质量落地；
3. 参与前端工程体系建设，沉淀可复用的组件与工具；
4. 关注线上性能与稳定性，持续优化首屏与交互指标。

任职要求
1. 本科及以上学历，计算机相关专业，3 年以上前端开发经验；
2. 精通 React 与 TypeScript，熟悉现代前端工程化工具链；
3. 熟悉浏览器渲染原理与性能优化手段，有大型项目经验；
4. 有良好的沟通能力与团队协作意识，英文读写良好者优先。

加分项
有国际化（i18n）或多语言产品经验。

福利待遇
六险一金、免费三餐、租房补贴、年度体检。

工作地点
北京市海淀区中关村大街 1 号

投递方式
简历发送至 careers@example.com，邮件标题注明「姓名-高级前端工程师」。`,
  },
  {
    id: 'j-02', company: '小红书', title: '前端开发工程师（社区）',
    city: '上海', district: '黄浦区', salaryRaw: '20-32K·13薪',
    salaryMin: 20000, salaryMax: 32000, salaryMonths: 13, status: 'new',
    source: 'BOSS直聘', sourceUrl: 'https://www.zhipin.com/job_detail/a913e.html',
    capturedAt: '2025-03-11T11:05:00', experience: '3-5年', education: '本科', headcount: 3,
    jobType: '全职', skills: ['React', 'React Native', '小程序'],
    description: '负责社区业务前端开发，覆盖 Web 与小程序双端；参与性能优化与体验改造。',
    requirements: '熟悉 React 生态，有移动端性能优化经验；有跨端开发经验者优先。',
    workplace: '上海市黄浦区马当路 388 号', contact: 'hr@xiaohongshu.example.com',
    applyUrl: 'https://www.zhipin.com/job_detail/a913e.html',
    publishDate: '2025-03-09', deadline: null, tags: ['双端'], notes: '', attachments: [],
    truncated: false,
  },
  {
    id: 'j-03', company: '腾讯', title: 'Web 前端工程师',
    city: '深圳', district: '南山区', salaryRaw: '18-30K·16薪',
    salaryMin: 18000, salaryMax: 30000, salaryMonths: 16, status: 'interview',
    source: '腾讯招聘', sourceUrl: 'https://careers.tencent.com/job/1024',
    capturedAt: '2025-03-10T18:40:00', experience: '3-5年', education: '本科', headcount: 1,
    jobType: '全职', skills: ['Vue', 'TypeScript', '工程化'],
    description: '负责云产品控制台的前端开发与架构演进，建设组件库与低代码能力。',
    requirements: '熟悉 Vue 或 React 源码机制，有复杂表单与可视化项目经验。',
    workplace: '深圳市南山区科技园腾讯滨海大厦', contact: 'join@tencent.example.com',
    applyUrl: 'https://careers.tencent.com/job/1024',
    publishDate: '2025-03-06', deadline: '2025-04-06', tags: ['一面通过'], notes: '一面偏基础，二面可能考工程化。',
    attachments: [], truncated: false,
  },
  {
    id: 'j-04', company: '蚂蚁集团', title: '前端技术专家',
    city: '杭州', district: '西湖区', salaryRaw: '30-50K·16薪',
    salaryMin: 30000, salaryMax: 50000, salaryMonths: 16, status: 'applied',
    source: 'BOSS直聘', sourceUrl: 'https://www.zhipin.com/job_detail/c77d1.html',
    capturedAt: '2025-03-10T16:22:00', experience: '5-10年', education: '本科', headcount: 1,
    jobType: '全职', skills: ['架构设计', '微前端', 'Node.js'],
    description: '负责金融级前端架构设计与技术选型，推动团队工程效率提升。',
    requirements: '五年以上前端经验，主导过大型中后台或微前端体系建设。',
    workplace: '杭州市西湖区蚂蚁 A 空间', contact: 'talent@antgroup.example.com',
    applyUrl: 'https://www.zhipin.com/job_detail/c77d1.html',
    publishDate: '2025-03-05', deadline: null, tags: ['高管面'], notes: '',
    attachments: [], truncated: false,
  },
  {
    id: 'j-05', company: '美团', title: '高级前端开发工程师',
    city: '北京', district: '朝阳区', salaryRaw: '20-35K·15.5薪',
    salaryMin: 20000, salaryMax: 35000, salaryMonths: 15.5, status: 'new',
    source: '拉勾', sourceUrl: 'https://www.lagou.com/jobs/9921.html',
    capturedAt: '2025-03-10T15:10:00', experience: '3-5年', education: '本科', headcount: 2,
    jobType: '全职', skills: ['React', 'Webpack', '监控'],
    description: '负责到店业务营销活动页与运营平台开发，支撑大促流量。',
    requirements: '扎实的 JavaScript 基础，熟悉前端监控与埋点体系。',
    workplace: '北京市朝阳区望京东路 6 号', contact: 'hr.meituan@example.com',
    applyUrl: 'https://www.lagou.com/jobs/9921.html',
    publishDate: '2025-03-08', deadline: '2025-03-30', tags: [], notes: '',
    attachments: [], truncated: false,
  },
  {
    id: 'j-06', company: '蔚来', title: '数字化前端工程师',
    city: '合肥', district: '蜀山区', salaryRaw: '15-25K',
    salaryMin: 15000, salaryMax: 25000, salaryMonths: null, status: 'applied',
    source: '蔚来招聘', sourceUrl: 'https://careers.nio.com/job/3312',
    capturedAt: '2025-03-10T10:30:00', experience: '1-3年', education: '本科', headcount: 2,
    jobType: '全职', skills: ['Vue', 'Element Plus', '数据可视化'],
    description: '负责企业内部数字化系统的前端开发，参与数据看板建设。',
    requirements: '熟悉 Vue 全家桶，有数据可视化项目经验。',
    workplace: '合肥市蜀山区蔚来汽车总部', contact: 'campus@nio.example.com',
    applyUrl: 'https://careers.nio.com/job/3312',
    publishDate: '2025-03-04', deadline: null, tags: [], notes: '',
    attachments: [], truncated: false,
  },
  {
    id: 'j-07', company: '网易', title: '前端工程师（游戏平台）',
    city: '杭州', district: '滨江区', salaryRaw: '18-28K·14薪',
    salaryMin: 18000, salaryMax: 28000, salaryMonths: 14, status: 'new',
    source: '网易招聘', sourceUrl: 'https://hr.163.com/job/77120',
    capturedAt: '2025-03-09T20:15:00', experience: '3-5年', education: '本科', headcount: 1,
    jobType: '全职', skills: ['React', 'H5', '互动开发'],
    description: '负责游戏平台官网与活动 H5 开发，参与互动玩法实现。',
    requirements: '有 H5 互动或游戏化项目经验，熟悉 Canvas 动画者优先。',
    workplace: '杭州市滨江区网易大厦', contact: 'gamehr@163.example.com',
    applyUrl: 'https://hr.163.com/job/77120',
    publishDate: '2025-03-07', deadline: null, tags: ['作品集'], notes: '',
    attachments: [], truncated: false,
  },
  {
    id: 'j-08', company: '快手', title: '前端研发工程师',
    city: '北京', district: '海淀区', salaryRaw: '22-38K·16薪',
    salaryMin: 22000, salaryMax: 38000, salaryMonths: 16, status: 'applied',
    source: '内推', sourceUrl: 'https://zhaopin.kuaishou.cn/job/55201',
    capturedAt: '2025-03-09T17:45:00', experience: '3-5年', education: '本科', headcount: 1,
    jobType: '全职', skills: ['React', 'SSR', '性能优化'],
    description: '负责快手主站 Web 端功能研发与首屏性能优化。',
    requirements: '熟悉 SSR 与服务端渲染链路，有大型站点性能治理经验。',
    workplace: '北京市海淀区上地西路 6 号', contact: 'referral@kuaishou.example.com',
    applyUrl: 'https://zhaopin.kuaishou.cn/job/55201',
    publishDate: '2025-03-06', deadline: null, tags: ['内推'], notes: '内推人：王同学。',
    attachments: [], truncated: false,
  },
  {
    id: 'j-09', company: '商汤科技', title: '前端工程师',
    city: '北京', district: '海淀区', salaryRaw: '16-26K',
    salaryMin: 16000, salaryMax: 26000, salaryMonths: null, status: 'rejected',
    source: 'BOSS直聘', sourceUrl: 'https://www.zhipin.com/job_detail/f20a8.html',
    capturedAt: '2025-03-09T14:02:00', experience: '3-5年', education: '硕士', headcount: 1,
    jobType: '全职', skills: ['React', 'Three.js'],
    description: '负责 AI 平台前端与三维可视化开发。',
    requirements: '熟悉 WebGL 或 Three.js，有算法平台经验者优先。',
    workplace: '北京市海淀区中关村软件园', contact: 'hr@sensetime.example.com',
    applyUrl: 'https://www.zhipin.com/job_detail/f20a8.html',
    publishDate: '2025-02-28', deadline: null, tags: [], notes: '要求硕士，简历未过。',
    attachments: [], truncated: false,
  },
  {
    id: 'j-10', company: '米哈游', title: 'Web 前端开发',
    city: '上海', district: '徐汇区', salaryRaw: '20-35K·14薪',
    salaryMin: 20000, salaryMax: 35000, salaryMonths: 14, status: 'offer',
    source: '米哈游招聘', sourceUrl: 'https://jobs.mihoyo.com/job/10992',
    capturedAt: '2025-03-08T19:20:00', experience: '3-5年', education: '本科', headcount: 2,
    jobType: '全职', skills: ['React', 'Next.js', '国际化'],
    description: '负责官网与社区产品的前端开发，支持多语言与多地区发行。',
    requirements: '熟悉 React 与 Next.js，有国际化站点经验。',
    workplace: '上海市徐汇区宜山路 700 号', contact: 'talent@mihoyo.example.com',
    applyUrl: 'https://jobs.mihoyo.com/job/10992',
    publishDate: '2025-02-25', deadline: null, tags: ['已发 offer', '待答复'], notes: '年包 42 万，需在下周五前答复。',
    attachments: ['offer-letter.pdf'], truncated: false,
  },
  {
    id: 'j-11', company: '京东', title: '前端开发工程师',
    city: '北京', district: '大兴区', salaryRaw: '18-28K·14薪',
    salaryMin: 18000, salaryMax: 28000, salaryMonths: 14, status: 'applied',
    source: '拉勾', sourceUrl: 'https://www.lagou.com/jobs/8891.html',
    capturedAt: '2025-03-08T15:35:00', experience: '3-5年', education: '本科', headcount: 4,
    jobType: '全职', skills: ['Vue', '小程序', '组件库'],
    description: '负责京东零售营销前端开发与组件库维护。',
    requirements: '熟悉 Vue 或 React，有组件库建设经验者优先。',
    workplace: '北京市大兴区亦庄经济开发区', contact: 'jdhr@example.com',
    applyUrl: 'https://www.lagou.com/jobs/8891.html',
    publishDate: '2025-03-03', deadline: null, tags: [], notes: '',
    attachments: [], truncated: false,
  },
  {
    id: 'j-12', company: '得物', title: '前端工程师（交易）',
    city: '上海', district: '杨浦区', salaryRaw: '20-30K·13薪',
    salaryMin: 20000, salaryMax: 30000, salaryMonths: 13, status: 'new',
    source: 'BOSS直聘', sourceUrl: 'https://www.zhipin.com/job_detail/d71b2.html',
    capturedAt: '2025-03-08T11:12:00', experience: '3-5年', education: '本科', headcount: 2,
    jobType: '全职', skills: ['React', 'Hybrid', '性能优化'],
    description: '负责交易链路前端开发，优化下单转化与页面性能。',
    requirements: '有电商交易或 Hybrid 容器经验，熟悉前端性能指标。',
    workplace: '上海市杨浦区互联宝地', contact: 'hr@dewu.example.com',
    applyUrl: 'https://www.zhipin.com/job_detail/d71b2.html',
    publishDate: '2025-03-07', deadline: null, tags: [], notes: '',
    attachments: [], truncated: false,
  },
  {
    id: 'j-13', company: '携程', title: '前端开发工程师（机票）',
    city: '上海', district: '长宁区', salaryRaw: '15-25K·13薪',
    salaryMin: 15000, salaryMax: 25000, salaryMonths: 13, status: 'archived',
    source: '携程招聘', sourceUrl: 'https://jobs.ctrip.com/job/20481',
    capturedAt: '2025-03-07T18:00:00', experience: '3-5年', education: '本科', headcount: 3,
    jobType: '全职', skills: ['Angular', 'TypeScript'],
    description: '负责机票预订流程前端开发与体验优化。',
    requirements: '熟悉 Angular 或 React，有复杂业务流程经验。',
    workplace: '上海市长宁区凌空 SOHO', contact: 'jobs@ctrip.example.com',
    applyUrl: 'https://jobs.ctrip.com/job/20481',
    publishDate: '2025-02-20', deadline: null, tags: ['已过期'], notes: '岗位已关闭。',
    attachments: [], truncated: false,
  },
  {
    id: 'j-14', company: '理想汽车', title: '前端工程师',
    city: '北京', district: '顺义区', salaryRaw: '20-35K',
    salaryMin: 20000, salaryMax: 35000, salaryMonths: null, status: 'new',
    source: 'BOSS直聘', sourceUrl: 'https://www.zhipin.com/job_detail/a39c0.html',
    capturedAt: '2025-03-07T14:28:00', experience: '3-5年', education: '本科', headcount: 2,
    jobType: '全职', skills: ['Vue', 'Electron', '车机'],
    description: '负责智能座舱应用的前端开发，参与车机 H5 与桌面端工具建设。',
    requirements: '熟悉 Vue 与 Electron，有车机或 IoT 项目经验者优先。',
    workplace: '北京市顺义区理想汽车研发中心', contact: 'auto@lixiang.example.com',
    applyUrl: 'https://www.zhipin.com/job_detail/a39c0.html',
    publishDate: '2025-03-05', deadline: null, tags: [], notes: '',
    attachments: [], truncated: false,
  },
  {
    id: 'j-15', company: '哔哩哔哩', title: '前端开发工程师',
    city: '上海', district: '杨浦区', salaryRaw: '16-26K·13薪',
    salaryMin: 16000, salaryMax: 26000, salaryMonths: 13, status: 'new',
    source: '哔哩哔哩招聘', sourceUrl: 'https://jobs.bilibili.com/job/8812',
    capturedAt: '2025-03-07T10:05:00', experience: '1-3年', education: '本科', headcount: 2,
    jobType: '全职', skills: ['Vue', 'SSR', '播放器'],
    description: '负责视频播放页与会员业务前端开发。',
    requirements: '熟悉 Vue 或 React，有播放器或富交互经验者优先。',
    workplace: '上海市杨浦区国正中心', contact: 'bilibili-hr@example.com',
    applyUrl: 'https://jobs.bilibili.com/job/8812',
    publishDate: '2025-03-04', deadline: null, tags: [], notes: '',
    attachments: [], truncated: false,
  },
  {
    id: 'j-16', company: '阿里巴巴', title: '前端工程师（淘天）',
    city: '杭州', district: '余杭区', salaryRaw: '22-35K·16薪',
    salaryMin: 22000, salaryMax: 35000, salaryMonths: 16, status: 'applied',
    source: '内推', sourceUrl: 'https://talent.alibaba.com/job/66231',
    capturedAt: '2025-03-06T17:50:00', experience: '3-5年', education: '本科', headcount: 5,
    jobType: '全职', skills: ['React', '低代码', 'Node.js'],
    description: '负责淘宝交易与营销场景前端研发，参与低代码搭建平台建设。',
    requirements: '熟悉 React 生态与 Node.js，有低代码或搭建平台经验者优先。',
    workplace: '杭州市余杭区阿里巴巴西溪园区', contact: 'referral@alibaba.example.com',
    applyUrl: 'https://talent.alibaba.com/job/66231',
    publishDate: '2025-03-02', deadline: null, tags: ['内推'], notes: '',
    attachments: [], truncated: false,
  },
  {
    id: 'j-17', company: '字节跳动', title: '前端架构师',
    city: '北京', district: '海淀区', salaryRaw: '40-60K·15薪',
    salaryMin: 40000, salaryMax: 60000, salaryMonths: 15, status: 'interview',
    source: 'BOSS直聘', sourceUrl: 'https://www.zhipin.com/job_detail/77e0b.html',
    capturedAt: '2025-03-06T11:20:00', experience: '5-10年', education: '本科', headcount: 1,
    jobType: '全职', skills: ['架构设计', '微前端', '工程化', '团队管理'],
    description: '负责中台前端架构演进，制定技术规范并推动跨团队落地。',
    requirements: '八年以上前端经验，主导过大型前端体系建设与团队管理。',
    workplace: '北京市海淀区大钟寺广场 1 号楼', contact: 'arch@bytedance.example.com',
    applyUrl: 'https://www.zhipin.com/job_detail/77e0b.html',
    publishDate: '2025-03-01', deadline: null, tags: ['三面'], notes: '和 j-01 同公司，注意别投重。',
    attachments: [], truncated: false,
  },
  {
    id: 'j-18', company: '小红书', title: '资深前端工程师',
    city: '上海', district: '黄浦区', salaryRaw: '28-45K·14薪',
    salaryMin: 28000, salaryMax: 45000, salaryMonths: 14, status: 'interview',
    source: '内推', sourceUrl: 'https://job.xiaohongshu.com/job/33091',
    capturedAt: '2025-03-05T16:40:00', experience: '5-10年', education: '本科', headcount: 1,
    jobType: '全职', skills: ['React', '性能优化', '团队协作'],
    description: '负责社区核心页面架构与性能优化，带领小组完成业务目标。',
    requirements: '五年以上前端经验，有性能优化专项经验与团队协作能力。',
    workplace: '上海市黄浦区 SOHO 复兴广场', contact: 'referral@xiaohongshu.example.com',
    applyUrl: 'https://job.xiaohongshu.com/job/33091',
    publishDate: '2025-03-03', deadline: null, tags: ['内推', '同公司'], notes: '',
    attachments: [], truncated: false,
  },
  {
    id: 'j-19', company: '字节跳动', title: '高级前端工程师',
    city: '北京', district: '海淀区', salaryRaw: '28-42K·15薪',
    salaryMin: 28000, salaryMax: 42000, salaryMonths: 15, status: 'new',
    source: '拉勾', sourceUrl: 'https://www.lagou.com/jobs/10931.html',
    capturedAt: '2025-03-11T09:40:00', experience: '3-5年', education: '本科', headcount: 2,
    jobType: '全职', skills: ['React', 'TypeScript', 'Node.js'],
    description: '负责国际化业务 Web 端的功能开发与体验优化，参与工程体系建设。',
    requirements: '精通 React 与 TypeScript，熟悉现代前端工程化工具链。',
    workplace: '北京市海淀区中关村大街 1 号', contact: 'careers@example.com',
    applyUrl: 'https://www.lagou.com/jobs/10931.html',
    publishDate: '2025-03-10', deadline: null, tags: [], notes: '',
    attachments: [], truncated: false, duplicateOf: 'j-01',
  },
];

/* 用原文回溯的规则补齐 evidence / confidence，等价于 verify.ts 的演示结果 */
function buildRaw(j) {
  const lines = [
    j.title,
    `${j.company} · ${j.city}${j.district} · ${j.experience} · ${j.education}`,
    j.salaryRaw,
    `岗位类型：${j.jobType}`,
    `招聘人数：${j.headcount} 人`,
  ];
  if (j.publishDate) lines.push(`发布时间：${j.publishDate}`);
  if (j.deadline) lines.push(`截止日期：${j.deadline}`);
  lines.push(
    '',
    '职位描述',
    j.description,
    '',
    '任职要求',
    j.requirements,
    '',
    '工作地点',
    j.workplace,
    '',
    '联系方式',
    j.contact,
  );
  return lines.join('\n');
}

const JOBS = RAW_JOBS.map((j, i) => {
  const sourceExpired = EXPIRED_IDS.has(j.id);
  const raw = j.raw || buildRaw(j);
  const evidence = { ...(j.evidence || {}) };
  const confidence = {};
  const probe = (field, quote) => {
    if (quote && raw.includes(quote) && !evidence[field]) {
      evidence[field] = quote;
    }
  };
  probe('company', j.company);
  probe('title', j.title);
  probe('city', j.city);
  probe('district', j.district);
  probe('workplace', j.workplace);
  probe('salaryRaw', j.salaryRaw);
  probe('experience', j.experience);
  probe('education', j.education);
  probe('jobType', j.jobType);
  probe('headcount', `招聘人数：${j.headcount} 人`);
  probe('publishDate', `发布时间：${j.publishDate}`);
  probe('deadline', `截止日期：${j.deadline}`);
  probe('skills', j.skills[0]);
  probe('description', j.description);
  probe('requirements', j.requirements);
  probe('contact', j.contact);
  Object.keys(evidence).forEach((key) => {
    if (raw.includes(evidence[key])) confidence[key] = 'high';
  });
  Object.assign(confidence, j.confidence || {});
  if (confidence.jobType === 'manual') delete evidence.jobType;

  // 有值但没有原文片段：来自页面元数据（链接、发布时间等），标记为中
  ['title', 'company', 'jobType', 'city', 'district', 'workplace', 'salaryRaw', 'experience',
    'education', 'headcount', 'publishDate', 'deadline', 'skills', 'description',
    'requirements', 'contact', 'applyUrl'].forEach((key) => {
    const hasValue = Array.isArray(j[key]) ? j[key].length : j[key] != null && j[key] !== '';
    if (hasValue && !confidence[key]) confidence[key] = 'medium';
  });

  return {
    ...j,
    collectionId: j.collectionId ?? (UNCATEGORIZED_IDS.has(j.id) ? null : (COLLECTION_OF[j.id] || 'col-frontend')),
    sourceExpired,
    extract: j.extract || 'model',
    captureId: j.captureId || `9c4e2a1b-6f3d-4b8a-9e21-${String(i + 1).padStart(12, '0')}`,
    raw: sourceExpired ? null : raw,   // 正文只存在 captures.jsonl，过期即不可读
    evidence,
    confidence,
    annualMin: j.salaryMin ? Math.round(j.salaryMin * (j.salaryMonths || 12) / 10000 * 10) / 10 : null,
    annualMax: j.salaryMax ? Math.round(j.salaryMax * (j.salaryMonths || 12) / 10000 * 10) / 10 : null,
  };
});

const FIELD_GROUPS = [
  {
    title: '岗位信息',
    fields: [
      { key: 'title', label: '岗位名称', type: 'text' },
      { key: 'company', label: '公司', type: 'text' },
      { key: 'jobType', label: '岗位类型', type: 'text', placeholder: '全职 / 实习 / 兼职' },
      { key: 'city', label: '城市', type: 'text', half: true },
      { key: 'district', label: '区域', type: 'text', half: true },
      { key: 'workplace', label: '工作地点', type: 'text' },
      { key: 'salaryRaw', label: '薪资原文', type: 'text', placeholder: '例如 15-25K·14薪' },
    ],
  },
  {
    title: '任职要求',
    fields: [
      { key: 'experience', label: '经验要求', type: 'text', half: true },
      { key: 'education', label: '学历要求', type: 'text', half: true },
      { key: 'headcount', label: '招聘人数', type: 'number', half: true },
      { key: 'publishDate', label: '发布时间', type: 'text', half: true, placeholder: 'YYYY-MM-DD' },
      { key: 'skills', label: '技能标签', type: 'tags' },
      { key: 'requirements', label: '任职要求', type: 'textarea' },
    ],
  },
  {
    title: '职位描述',
    fields: [
      { key: 'description', label: '职位描述', type: 'textarea' },
    ],
  },
  {
    title: '联系与投递',
    fields: [
      { key: 'contact', label: '联系方式', type: 'text' },
      { key: 'applyUrl', label: '投递地址', type: 'text' },
      { key: 'deadline', label: '截止日期', type: 'text', half: true, placeholder: 'YYYY-MM-DD' },
    ],
  },
];

const PENDING = [
  {
    id: 'c-4821', title: '资深前端工程师（增长）- 小红书', source: 'BOSS直聘',
    url: 'https://www.zhipin.com/job_detail/91b2c.html', size: 8421,
    state: 'processing', progress: 62, at: '14:31', jsonLd: false,
    note: '模型抽取中 · 预计还需要 4 秒',
  },
  {
    id: 'c-4820', title: '前端开发工程师 - 得物', source: 'BOSS直聘',
    url: 'https://www.zhipin.com/job_detail/d71b3.html', size: 12048,
    state: 'queued', progress: 0, at: '14:31', jsonLd: false, note: '排队第 1 位',
  },
  {
    id: 'c-4819', title: 'Web 前端工程师 - 腾讯云', source: '腾讯招聘',
    url: 'https://careers.tencent.com/job/1050', size: 6032,
    state: 'queued', progress: 0, at: '14:30', jsonLd: true, note: '排队第 2 位 · 将走 JSON-LD 快路径',
  },
  {
    id: 'c-4818', title: '前端工程师 - 某创业公司', source: '猎聘',
    url: 'https://www.liepin.com/job/19302.shtml', size: 3110,
    state: 'failed', progress: 0, at: '14:28', jsonLd: false,
    note: '模型返回不是合法 JSON，已自动重试 1 次',
  },
  {
    id: 'c-4817', title: '高级前端工程师 - 字节跳动', source: 'BOSS直聘',
    url: 'https://www.zhipin.com/job_detail/8f21c.html', size: 7180,
    state: 'done', progress: 100, at: '14:20', jsonLd: false,
    note: '已入库 · 用时 6.2 秒 · deepseek-chat',
  },
  {
    id: 'c-4816', title: '前端技术专家 - 蚂蚁集团', source: 'BOSS直聘',
    url: 'https://www.zhipin.com/job_detail/c77d1.html', size: 9644,
    state: 'done', progress: 100, at: '14:12', jsonLd: false,
    note: '已入库 · 用时 6.8 秒 · deepseek-chat',
  },
];
