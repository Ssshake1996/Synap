// Only fold linguistic signals and local search keys. Never fold object identities, values, paths or hashes.
// This finite table covers common technical terms. It is not a general script converter.
const variants = new Map(
  '單单 獨独 過过 測测 試试 問问 題题 組组 順顺 敗败 報报 誤误 錯错 異异 時时 間间 樣样 掛挂 會会 舊旧 讀读 寫写 內内 緩缓 儲储 體体 應应 請请 觀观 證证 據据 確确 認认 驗验 複复 實实 結结 論论 個个 項项 無无 競竞 爭争 併并 並并 發发 綠绿 紅红 沒没 門门 檻槛 顯显 檔档 碼码 亂乱 編编 輸输 網网 絡络 連连 線线 臺台 後后 這这 裡里 機机 徑径 錄录 環环 設设 備备 執执 資资 類类 為为 預预 計计 數数 庫库 動动 閉闭 開开 啟启 換换 劃划 繼继 續续 還还 點点 閱阅 訊讯 稱称 義义 傳传 懷怀 許许 僅仅 鑰钥 憑凭 總总 邊边 從从 隱隐 裝装 詢询 辦办 達达 獲获 權权 選选 驅驱 觸触 載载 運运 識识 別别 範范 釋释 遲迟 記记 規规 驟骤 較较 軟软 終终 偵侦 適适 議议 閾阈 針针 狀状 態态 擊击 變变 髒脏 談谈 輪轮 構构 復复 爲为 對对 補补 參参 軸轴 劑剂 熱热 迴回 賬账 給给 徵征 種种 縮缩 寬宽 潔洁 遺遗'
    .split(' ')
    .map((p) => [p[0], p[1]]),
)
const variantChars = new RegExp('[' + [...variants.keys()].join('') + ']', 'gu')
export function foldChinese(text: string) {
  return text.normalize('NFKC').replace(variantChars, (k) => variants.get(k)!)
}

// Map phrases before classifying topics/actions so "合跑" and "整组跑" share one dictionary key.
export function language(text: string) {
  return foldChinese(text)
    .replace(/(?<=\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu, '')
    .replace(
      /(?:单独|单条|单个|单项|单独把目标|独立)(?:运行|执行|跑|测)|独跑|只跑(?:这)?一(?:个|条)(?:用例)?/g,
      '单跑',
    )
    .replace(
      /(?:整批|整套|批量|全量|一块|一并|放一起|连着)(?:运行|执行|跑|测)|合跑|一起执行|全套用例/g,
      '整组',
    )
    .replace(
      /(?:空等|静置|等待|只等|等)(?:了)?(?:相同|同样|一样|等长)(?:的)?(?:长的时间|长时间|的?时间|长|久|时长)/g,
      '等时等待',
    )
    .replace(/快取|(?<![a-z0-9_])cache(?![a-z0-9_])/gi, '缓存')
    .replace(/逾时|(?<![a-z0-9_])(?:time[ -]?out|timed out|ETIMEDOUT)(?![a-z0-9_])/gi, '超时')
    .replace(/没办法|没法|无法做到/g, '无法')
    .replace(/(?:复测|复验|测量)(?:已)?确认/g, '实测')
    .replace(/接着排查|接着查|接上文/g, '继续')
    .replace(/重新跑|重试原用例|重测|复跑/g, '复测')
}
export const speculative =
  /如果|假设|假如|假若|要是|倘若|可能|也许|或许|应该会|猜测|猜想|怀疑|听说|据说|据称|转述|复述|有人说|比如|文档|举例|引用|示例|例如|是否|会不会|能不能|有没(?:有)?可能|不一定|不确定|不能确定|(?:尚未|未|无法|不能|难以|还没|没有)(?:实际)?(?:确认|证实|验证|断定)|误报|(?:说法|结论).{0,5}(?:错|不对)|推翻|[“”「」『』]|[\x60"]|(?:example|suppose|hypothetical|quoted)\b/i
const failed =
  /(?:未|没(?:有)?|不|无法)(?:能|再)?(?:通过|修复成功|复测成功|验证成功|成功|解决掉)|没过|未过关|失败|挂(?:了|掉)?$|挂了|报错|超时|复现|出错|出问题|异常|不正常|不一致|(?:^|[^a-z])fail(?:ed)?(?![a-z])/i
const passed = /通过|正常|没问题|成功|过了|(?:^|[^a-z])(?:pass(?:ed)?|ok)(?![a-z])|绿了/i
const negatedFailure =
  /(?:没(?:有)?|未|不)(?:再|会|发生|出现|发现|遇到)?(?:失败|复现|报错|出错|挂了?|异常|错误)/g
const noTimeout =
  /(?:没(?:有)?|未|不)(?:再|会|发生|出现|发现|遇到|触发)?(?:了|过)?超时|并非超时|(?:超时|时限)(?:配置|阈值|设置|参数)/g
export function resultWords(text: string) {
  const unnegated = text
    .replace(noTimeout, ' ')
    .replace(/(?:无法|难以|没能|未能|不能|很难)(?:稳定|再次)?复现/g, ' ')
  const clean = unnegated.replace(negatedFailure, ' ')
  const negative = failed.test(clean)
  const affirmative = clean.replace(
    /(?:没(?:有)?|未|无法|不)(?:能|再)?(?:通过|过关|修复成功|复测成功|验证成功|成功|正常|解决了?)/g,
    ' ',
  )
  return { clean, negative, positive: passed.test(affirmative), cleared: clean !== unnegated }
}

export function testResult(part: string) {
  if (
    /跳过|不清楚|未跑|未知|没有结果|没测|(?:未|没(?:有)?|不)(?:实际|真正)?(?:执行|运行|做|跑|测)|还没|尚未|没试|并非|不是/.test(
      part,
    )
  )
    return 'unknown'
  const { negative, positive, cleared } = resultWords(part)
  if (negative && (positive || cleared)) return 'conflict'
  if (negative) return 'fail'
  return positive || cleared ? 'ok' : 'unknown'
}
