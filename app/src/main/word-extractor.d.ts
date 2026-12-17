/**
 * word-extractor 没带类型声明。只用得到一个方法：给 Buffer 或路径，拿回正文。
 * 返回值还有 getHeaders / getFootnotes 之类，简历用不上。
 */
declare module 'word-extractor' {
  export default class WordExtractor {
    extract(source: string | Buffer): Promise<{ getBody(): string }>
  }
}
