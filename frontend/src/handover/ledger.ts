import { listRows } from '@/data/local-store'
import { MODULE_BY_KEY } from '@/data/modules'

export const materialKinds = ['简报正文', '离线摘录', '发布清单'] as const
export const receivingDesks = ['早班', '晚班', '发布值守'] as const
export type MaterialKind = typeof materialKinds[number]
export type Desk = typeof receivingDesks[number]

type Source = { module: string; row: number; title: string; state: string }
type Material = { id: string; title: string; kind: MaterialKind; createdAt?: string; revisions: Revision[] }
type Revision = { number: number; body: string; createdAt: string; state: '草稿' | '已核发' | '已撤回'; source?: Source }
type Handover = { id: string; materialId: string; revision: number; desk: Desk; state: '待领取' | '已领取' | '已办结' | '已退回'; createdAt: string; receipt?: Receipt }
type Receipt = { materialTitle: string; body: string; kind: MaterialKind; revision: number; source?: Source; receivedAt: string; resolution?: string }
export type BatchReceiptLine = { materialId: string; materialTitle: string; kind: MaterialKind; revision: number; body: string; source?: Source; receivedAt: string }
export type BatchReceiptMode = '先领' | '整套' | '补收'
export type BatchReceipt = { id: string; mode: BatchReceiptMode; receivedAt: string; lines: BatchReceiptLine[] }
export type BatchState = '待送交' | '待领取' | '部分领取' | '已领取' | '已办结' | '已退回'
export type Batch = {
  id: string
  title: string
  desk: Desk
  items: { materialId: string; revision: number }[]
  state: BatchState
  createdAt: string
  sentAt?: string
  receipts: BatchReceipt[]
  resolution?: string
}
type Event = { id: string; at: string; action: string; target: string; desk?: Desk }
export type ReceiptCheck = { id: string; title: string; revision: number; result: '相符' | '有出入'; note: string; checkedAt: string }
type Ledger = { version: 1; materials: Material[]; handovers: Handover[]; batches: Batch[]; events: Event[]; checks: ReceiptCheck[] }

const storageKey = 'inject-filter-desk:handover:v1'
const now = () => new Date().toISOString()
const id = () => globalThis.crypto?.randomUUID?.() ?? `local-${Date.now()}-${Math.random().toString(36).slice(2)}`

export function readLedger(): Ledger {
  const data = localStorage.getItem(storageKey)
  if (!data) return { version: 1, materials: [], handovers: [], batches: [], events: [], checks: [] }
  const loaded = JSON.parse(data) as Partial<Ledger>
  if (loaded.version !== 1 || !Array.isArray(loaded.materials) || !Array.isArray(loaded.handovers) || !Array.isArray(loaded.events)) {
    throw new Error('交接台账格式无法读取')
  }
  return { version: 1, materials: loaded.materials, handovers: loaded.handovers,
    batches: Array.isArray(loaded.batches) ? loaded.batches : [], events: loaded.events,
    checks: Array.isArray(loaded.checks) ? loaded.checks : [] }
}

function update<T>(operation: (ledger: Ledger) => T): T {
  const ledger = readLedger()
  const result = operation(ledger)
  localStorage.setItem(storageKey, JSON.stringify(ledger))
  return result
}

function append(ledger: Ledger, action: string, target: string, desk?: Desk) {
  ledger.events.push({ id: id(), at: now(), action, target, desk })
}

function materialAt(ledger: Ledger, key: string) {
  const item = ledger.materials.find(r => r.id === key)
  if (!item) throw new Error('没有找到此材料')
  return item
}

function revisionAt(item: Material, number: number) {
  const revision = item.revisions.find(r => r.number === number)
  if (!revision) throw new Error('没有找到此材料版本')
  return revision
}

function handoverAt(ledger: Ledger, key: string) {
  const item = ledger.handovers.find(r => r.id === key)
  if (!item) throw new Error('没有找到此交接')
  return item
}

function batchAt(ledger: Ledger, key: string) {
  const item = ledger.batches.find(r => r.id === key)
  if (!item) throw new Error('没有找到此交接批次')
  return item
}

function batchItem(ledger: Ledger, link: Batch['items'][number]) {
  const material = materialAt(ledger, link.materialId)
  const revision = revisionAt(material, link.revision)
  return { material, revision }
}

export function listSourceRecords() {
  return ['filter', 'whitelist', 'sanitize', 'batch'].flatMap(module => {
    const info = MODULE_BY_KEY.get(module)
    return info ? listRows(module).map(row => ({ module, row: row.id, title: `${info.name} · ${row[info.fields[0]]}`, state: row.status })) : []
  })
}

function makeRevision(number: number, body: string, source?: Source): Revision {
  const text = body.trim()
  if (!text || text.length > 60000) throw new Error('正文须为 1 至 60000 字符')
  return { number, body: text, createdAt: now(), state: '草稿', source }
}

export function registerMaterial(title: string, kind: MaterialKind, body: string, source?: Source) {
  const label = title.trim()
  if (!label || label.length > 80) throw new Error('标题须为 1 至 80 字符')
  if (!materialKinds.includes(kind)) throw new Error('材料类别无效')
  return update(ledger => {
    const item = { id: id(), title: label, kind, revisions: [makeRevision(1, body, source)] }
    ledger.materials.push(item)
    append(ledger, '登记材料', item.id)
    return item.id
  })
}

export function reviseMaterial(key: string, body: string, source?: Source) {
  return update(ledger => {
    const item = materialAt(ledger, key)
    const number = item.revisions[item.revisions.length - 1].number + 1
    item.revisions.push(makeRevision(number, body, source))
    append(ledger, '登记修订', item.id)
  })
}

export function changeRelease(key: string, number: number, next: '已核发' | '已撤回') {
  return update(ledger => {
    const revision = revisionAt(materialAt(ledger, key), number)
    if (next === '已核发' && revision.state !== '草稿') throw new Error('只能核发草稿版本')
    if (next === '已撤回' && revision.state !== '已核发') throw new Error('只能撤回已核发版本')
    revision.state = next
    append(ledger, next === '已核发' ? '核发材料' : '撤回核发', key)
  })
}

export function dispatchMaterial(key: string, number: number, desk: Desk) {
  if (!receivingDesks.includes(desk)) throw new Error('接班席无效')
  return update(ledger => {
    const item = materialAt(ledger, key)
    const revision = revisionAt(item, number)
    if (revision.state !== '已核发') throw new Error('该版本当前未核发')
    const transfer: Handover = { id: id(), materialId: key, revision: number, desk, state: '待领取', createdAt: now() }
    ledger.handovers.push(transfer)
    append(ledger, '送交接班席', transfer.id, desk)
    return transfer.id
  })
}

export function receiveHandover(key: string) {
  return update(ledger => {
    const handover = handoverAt(ledger, key)
    if (handover.state !== '待领取') throw new Error('此交接已经受理')
    const material = materialAt(ledger, handover.materialId)
    const revision = revisionAt(material, handover.revision)
    if (revision.state !== '已核发') throw new Error('材料已失去领取资格')
    handover.receipt = { materialTitle: material.title, body: revision.body, revision: revision.number,
      kind: material.kind, source: revision.source, receivedAt: now() }
    handover.state = '已领取'
    append(ledger, '领取材料', key, handover.desk)
  })
}

export function resolveHandover(key: string, next: '已办结' | '已退回', explanation: string) {
  const reason = explanation.trim()
  if (!reason || reason.length > 300) throw new Error('办理说明须为 1 至 300 字符')
  return update(ledger => {
    const handover = handoverAt(ledger, key)
    if (handover.state !== '已领取' || !handover.receipt) throw new Error('只有已领取的交接可以办结或退回')
    handover.state = next
    handover.receipt.resolution = reason
    append(ledger, next === '已办结' ? '办结交接' : '退回交接', key, handover.desk)
  })
}

export function publicCatalog(ledger: Ledger) {
  return ledger.materials.flatMap(material => material.revisions.filter(r => r.state === '已核发').map(revision => ({
    title: material.title, kind: material.kind, version: revision.number, body: revision.body,
  })))
}

export function createBatch(title: string, desk: Desk, items: { materialId: string; revision: number }[]) {
  const label = title.trim()
  if (!label || label.length > 80) throw new Error('批次名称须为 1 至 80 字符')
  if (!receivingDesks.includes(desk)) throw new Error('接班席无效')
  if (!items.length) throw new Error('批次至少需要一份材料')
  if (new Set(items.map(r => r.materialId)).size !== items.length) throw new Error('同一材料只能在一个批次中出现一次')
  return update(ledger => {
    const chosen = items.map(link => {
      if (!Number.isSafeInteger(link.revision) || link.revision < 1) throw new Error('材料版本无效')
      const { material, revision } = batchItem(ledger, link)
      return { materialId: material.id, revision: revision.number }
    })
    const batch: Batch = { id: id(), title: label, desk, items: chosen, state: '待送交', createdAt: now(), receipts: [] }
    ledger.batches.push(batch)
    append(ledger, '编成交接批次', batch.id, desk)
    return batch.id
  })
}

// 交接批次只登记要送交的材料与版本；版本是否核发在送交和领取时按当时状态判断。
function releasedForBatch(ledger: Ledger, batch: Batch, received: Set<string>) {
  return batch.items.filter(link => !received.has(link.materialId))
}

function snapshot(ledger: Ledger, link: { materialId: string; revision: number }): BatchReceiptLine {
  const { material, revision } = batchItem(ledger, link)
  return { materialId: material.id, materialTitle: material.title, kind: material.kind,
    revision: revision.number, body: revision.body, source: revision.source, receivedAt: now() }
}

function refreshBatchState(batch: Batch) {
  const received = new Set(batch.receipts.flatMap(r => r.lines.map(line => line.materialId)))
  const allReceived = batch.items.every(link => received.has(link.materialId))
  batch.state = allReceived ? '已领取' : received.size ? '部分领取' : '待领取'
}

export function dispatchBatch(key: string) {
  return update(ledger => {
    const batch = batchAt(ledger, key)
    if (batch.state === '已领取' || batch.state === '已办结' || batch.state === '已退回') throw new Error('此批次已经领取，不能再次送交')
    const received = new Set(batch.receipts.flatMap(r => r.lines.map(line => line.materialId)))
    const pending = releasedForBatch(ledger, batch, received)
    const available = pending.filter(link => batchItem(ledger, link).revision.state === '已核发')
    if (!available.length) {
      const waiting = pending.map(link => batchItem(ledger, link).material.title).join('、')
      throw new Error(`批次内没有已核发材料，无法送交${waiting ? `（${waiting}尚未核发）` : ''}`)
    }
    batch.sentAt = now()
    batch.state = batch.receipts.length ? '部分领取' : '待领取'
    append(ledger, '整批送交接班席', batch.id, batch.desk)
  })
}

export function receiveBatch(key: string, mode: '先领' | '整套') {
  return update(ledger => {
    const batch = batchAt(ledger, key)
    if (batch.state === '待送交') throw new Error('此批次尚未送交，不能领取')
    if (batch.state === '已领取' || batch.state === '已办结' || batch.state === '已退回') throw new Error('此批次的材料已经全部领取')
    const received = new Set(batch.receipts.flatMap(r => r.lines.map(line => line.materialId)))
    const pending = releasedForBatch(ledger, batch, received)
    if (!pending.length) throw new Error('此批次的材料已经全部领取')
    const waiting = pending.filter(link => batchItem(ledger, link).revision.state !== '已核发')
    let chosen: typeof pending
    if (mode === '先领') {
      chosen = pending.filter(link => batchItem(ledger, link).revision.state === '已核发')
      if (!chosen.length) throw new Error('批次内没有已核发材料，无法先领')
    } else {
      if (waiting.length) {
        throw new Error(`原批还差：${waiting.map(link => {
          const { material, revision } = batchItem(ledger, link)
          return `《${material.title}》第 ${revision.number} 版（${revision.state}）`
        }).join('、')}，尚未核发，不能整套领取`)
      }
      chosen = pending
    }
    // 未核发的版本不能进入实收；已收过的材料不会在补收中再次生成实收。
    if (chosen.some(link => batchItem(ledger, link).revision.state !== '已核发')) throw new Error('未核发的材料不能作为已收到的材料')
    const receiptMode: BatchReceiptMode = batch.receipts.length ? '补收' : mode === '整套' ? '整套' : '先领'
    const receipt: BatchReceipt = { id: id(), mode: receiptMode, receivedAt: now(), lines: chosen.map(link => snapshot(ledger, link)) }
    batch.receipts.push(receipt)
    refreshBatchState(batch)
    append(ledger, receiptMode === '补收' ? '补收批次材料' : '领取批次材料', batch.id, batch.desk)
    return receipt.id
  })
}

export function resolveBatch(key: string, next: '已办结' | '已退回', explanation: string) {
  const reason = explanation.trim()
  if (!reason || reason.length > 300) throw new Error('办理说明须为 1 至 300 字符')
  return update(ledger => {
    const batch = batchAt(ledger, key)
    if (batch.state !== '已领取' || !batch.receipts.length) throw new Error('只有材料全部领取的批次可以办结或退回')
    batch.state = next
    batch.resolution = reason
    append(ledger, next === '已办结' ? '办结批次' : '退回批次', batch.id, batch.desk)
  })
}

export function internalBatchReceipt(ledger: Ledger, batchKey: string, receiptKey?: string) {
  const batch = batchAt(ledger, batchKey)
  const receipt = receiptKey ? batch.receipts.find(r => r.id === receiptKey) : batch.receipts[batch.receipts.length - 1]
  if (!receipt) throw new Error('尚无批次领取凭据')
  const primary = receipt.lines[0]
  if (!primary) throw new Error('批次回执没有材料正文')
  // 整批回执合并本批各次实际领取：每份材料只出现一次，并记录它是在哪一次实收的。
  const collected = batch.items.flatMap(link => {
    const hit = batch.receipts.flatMap(r => r.lines.map(line => ({ line, mode: r.mode }))).find(entry => entry.line.materialId === link.materialId)
    return hit ? [{ ...hit.line, mode: hit.mode }] : []
  })
  // 首份同时放在既有回执字段里，便于沿用现行回执复核。
  return { version: 1, receipt: { materialTitle: primary.materialTitle, body: primary.body,
    revision: primary.revision, receivedAt: receipt.receivedAt, batchId: batch.id, batchTitle: batch.title,
    batchMode: receipt.mode, lines: collected },
    batch: { title: batch.title, desk: batch.desk, state: batch.state,
      collections: batch.receipts.map(r => ({ mode: r.mode, receivedAt: r.receivedAt, materials: r.lines.map(line => line.materialTitle) })) } }
}


export function internalReceipt(ledger: Ledger, key: string) {
  const handover = handoverAt(ledger, key)
  if (!handover.receipt) throw new Error('尚无领取凭据')
  return { version: 1, ...handover }
}

export function recordReceiptCheck(title: string, revision: number, result: ReceiptCheck['result'], note: string) {
  const explanation = note.trim()
  if (!explanation || explanation.length > 300) throw new Error('核对说明须为 1 至 300 字符')
  return update(ledger => {
    const item = { id: id(), title, revision, result, note: explanation, checkedAt: now() }
    ledger.checks.push(item)
    append(ledger, `回执核对${result}`, item.id)
    return item.id
  })
}
