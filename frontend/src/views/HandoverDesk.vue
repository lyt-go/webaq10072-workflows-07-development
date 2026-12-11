<script setup lang="ts">
import { computed, ref } from 'vue'
import { internalBatchReceipt, internalReceipt, receivingDesks, receiveBatch, receiveHandover, resolveBatch, resolveHandover, type Batch, type Desk } from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'

const { ledger, notice, error, run } = useLedger()
const desk = ref<Desk>('早班')
const selected = ref('')
const batchSelected = ref('')
const explanation = ref('')
const batchExplanation = ref('')
const transfers = computed(() => ledger.value.handovers.filter(r => r.desk === desk.value))
const active = computed(() => transfers.value.find(r => r.id === selected.value))
const batches = computed(() => ledger.value.batches.filter(r => r.desk === desk.value))
const activeBatch = computed(() => batches.value.find(r => r.id === batchSelected.value))
const title = (key: string) => ledger.value.materials.find(r => r.id === key)?.title ?? '已归档材料'

function detail(materialId: string, revision: number) {
  const material = ledger.value.materials.find(r => r.id === materialId)
  const version = material?.revisions.find(r => r.number === revision)
  return { material, version }
}

function batchRows(batch: Batch) {
  const received = new Set(batch.receipts.flatMap(receipt => receipt.lines.map(line => line.materialId)))
  return batch.items.flatMap(link => {
    const { material, version } = detail(link.materialId, link.revision)
    if (!material || !version) return []
    return [{ link, title: material.title, revision: version.number, state: version.state, received: received.has(link.materialId) }]
  })
}

function batchMissing(batch: Batch) {
  return batchRows(batch).filter(row => !row.received && row.state !== '已核发')
}

function latestReceipt(batch: Batch) {
  return batch.receipts[batch.receipts.length - 1]
}

function receive(mode: '先领' | '整套') {
  const batch = activeBatch.value
  if (!batch) return
  run(() => receiveBatch(batch.id, mode), mode === '整套' ? '已按整批领取' : '已先领可领材料')
}

function resolve(next: '已办结' | '已退回') {
  if (run(() => { resolveHandover(selected.value, next, explanation.value); return true }, '办理结果已登记')) explanation.value = ''
}

function resolveWholeBatch(next: '已办结' | '已退回') {
  const batch = activeBatch.value
  if (!batch) return
  if (run(() => { resolveBatch(batch.id, next, batchExplanation.value); return true }, '批次办理结果已登记')) batchExplanation.value = ''
}

async function exportReceipt() {
  const { downloadJson } = await import('@/handover/download')
  run(() => downloadJson('handover-receipt.json', internalReceipt(ledger.value, selected.value)), '内部回执已生成')
}

async function exportBatchReceipt() {
  const batch = activeBatch.value
  if (!batch) return
  const { downloadJson } = await import('@/handover/download')
  run(() => downloadJson('handover-batch-receipt.json', internalBatchReceipt(ledger.value, batch.id, latestReceipt(batch)?.id)), '批次回执已生成')
}
</script>

<template>
  <section class="page handover-page">
    <header class="page-head"><div><h2>接班办理</h2><p class="page-desc">领取已核发材料、核对实收正文，再办结或退回。</p></div></header>
    <label>值守席 <select v-model="desk" @change="selected = ''; batchSelected = ''; explanation = ''; batchExplanation = ''"><option v-for="name in receivingDesks" :key="name">{{ name }}</option></select></label>

    <section aria-label="整批交接" data-testid="batch-receiving">
      <h3>整批交接</h3>
      <ul class="handover-list">
        <li v-for="batch in batches" :key="batch.id">
          <button class="btn" type="button" :data-testid="`batch-open-${batch.id}`" @click="batchSelected = batch.id; batchExplanation = ''">{{ batch.title }} · {{ batch.state }}</button>
          <span>{{ batch.receipts.length }} 次实收</span>
        </li>
        <li v-if="!batches.length">这个席位暂无整批交接</li>
      </ul>
      <section v-if="activeBatch" class="handover-card" aria-label="本次整批">
        <h3>{{ activeBatch.title }} · {{ activeBatch.state }}</h3>
        <p v-if="activeBatch.state === '待送交'" class="error-text">这批材料尚未送交，暂不能领取。</p>
        <ul class="batch-items">
          <li v-for="row in batchRows(activeBatch)" :key="row.link.materialId" :data-testid="`batch-line-${row.link.materialId}`">
            <span>{{ row.title }} · 第 {{ row.revision }} 版 · {{ row.state }}</span>
            <span v-if="row.received" class="pass-tag">已实收</span>
            <span v-else-if="row.state !== '已核发'" class="warn-tag">未核发，待补</span>
            <span v-else class="warn-tag">可领取</span>
          </li>
        </ul>
        <p v-if="batchMissing(activeBatch).length" class="batch-missing" role="status" data-testid="batch-missing">
          原批还差：<span v-for="(row, index) in batchMissing(activeBatch)" :key="row.link.materialId">{{ index ? '、' : '' }}《{{ row.title }}》第 {{ row.revision }} 版（{{ row.state }}）</span>，尚未核发，不能整套领取。
        </p>
        <div v-if="activeBatch.state === '待领取' || activeBatch.state === '部分领取'" class="page-actions">
          <button class="btn" type="button" data-testid="batch-receive-first" @click="receive('先领')">先领可领材料</button>
          <button class="btn primary" type="button" data-testid="batch-receive-all" @click="receive('整套')">整套领取</button>
        </div>
        <article v-for="receipt in activeBatch.receipts" :key="receipt.id" class="handover-card" data-testid="batch-receipt">
          <h4>{{ receipt.mode === '补收' ? '补收实收' : receipt.mode === '整套' ? '整套实收' : '先领实收' }} · {{ new Date(receipt.receivedAt).toLocaleString() }}</h4>
          <template v-for="line in receipt.lines" :key="line.materialId">
            <p><strong>{{ line.materialTitle }} · 第 {{ line.revision }} 版</strong></p>
            <p class="handover-body">{{ line.body }}</p>
            <p v-if="line.source">来源 {{ line.source.title }} · {{ line.source.state }}</p>
          </template>
        </article>
        <button v-if="activeBatch.receipts.length" class="btn" type="button" @click="exportBatchReceipt">下载批次内部回执</button>
        <div v-if="activeBatch.state === '已领取'" class="handover-form">
          <label>整批办理说明 <input v-model="batchExplanation" maxlength="300" /></label>
          <div><button class="btn primary" type="button" @click="resolveWholeBatch('已办结')">办结整批</button><button class="btn" type="button" @click="resolveWholeBatch('已退回')">退回整批</button></div>
        </div>
        <p v-if="activeBatch.resolution">办理说明 {{ activeBatch.resolution }}</p>
      </section>
    </section>

    <h3>逐份交接</h3>
    <ul class="handover-list">
      <li v-for="item in transfers" :key="item.id">
        <button class="btn" @click="selected = item.id; explanation = ''">{{ title(item.materialId) }} · 第 {{ item.revision }} 版</button>
        <span>{{ item.state }}</span>
      </li>
      <li v-if="!transfers.length">这个席位暂无交接</li>
    </ul>
    <section v-if="active" class="handover-card" aria-label="本次交接">
      <h3>{{ title(active.materialId) }} · {{ active.state }}</h3>
      <button v-if="active.state === '待领取'" class="btn primary" @click="run(() => receiveHandover(selected), '已领取材料')">领取材料</button>
      <template v-if="active.receipt">
        <h4>第 {{ active.receipt.revision }} 版实收正文</h4>
        <p class="handover-body">{{ active.receipt.body }}</p>
        <p v-if="active.receipt.source">来源 {{ active.receipt.source.title }} · {{ active.receipt.source.state }}</p>
        <p v-if="active.receipt.resolution">办理说明 {{ active.receipt.resolution }}</p>
        <button class="btn" @click="exportReceipt">下载内部回执</button>
      </template>
      <div v-if="active.state === '已领取'" class="handover-form">
        <label>办理说明 <input v-model="explanation" maxlength="300" /></label>
        <div><button class="btn primary" @click="resolve('已办结')">办结交接</button><button class="btn" @click="resolve('已退回')">退回交接</button></div>
      </div>
    </section>
    <p v-if="notice" role="status">{{ notice }}</p>
    <p v-if="error" role="alert" class="error-text">{{ error }}</p>
  </section>
</template>
