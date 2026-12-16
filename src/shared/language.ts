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
