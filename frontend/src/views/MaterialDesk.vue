<script setup lang="ts">
import { computed, ref } from 'vue'
import { changeRelease, createBatch, dispatchBatch, dispatchMaterial, listSourceRecords, materialKinds, receivingDesks, registerMaterial, reviseMaterial, type Batch, type Desk, type MaterialKind } from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'

const { ledger, notice, error, run } = useLedger()
const title = ref('')
const body = ref('')
const kind = ref<MaterialKind>('简报正文')
const source = ref('')
const selected = ref('')
const desk = ref<Desk>('早班')
const keyword = ref('')
const records = ref<ReturnType<typeof listSourceRecords>>([])
// 登记顺序展示，材料列表与批次面板分开滚动，互不影响。
const materials = computed(() => ledger.value.materials.filter(r => r.title.includes(keyword.value.trim())))
const current = computed(() => ledger.value.materials.find(r => r.id === selected.value))

const batchTitle = ref('')
const batchDesk = ref<Desk>('早班')
const batchItems = ref<{ materialId: string; revision: number }[]>([])

function detail(materialId: string, revision: number) {
  const material = ledger.value.materials.find(r => r.id === materialId)
  const version = material?.revisions.find(r => r.number === revision)
  return { material, version }
}

const batchChoices = computed(() => batchItems.value.flatMap(link => {
  const { material, version } = detail(link.materialId, link.revision)
  return material && version ? [{ link, title: material.title, revision: version.number, state: version.state }] : []
}))

function receivedIds(batch: Batch) {
  return new Set(batch.receipts.flatMap(receipt => receipt.lines.map(line => line.materialId)))
}

function batchRows(batch: Batch) {
  const received = receivedIds(batch)
  return batch.items.flatMap(link => {
    const { material, version } = detail(link.materialId, link.revision)
    if (!material || !version) return []
    const isReceived = received.has(link.materialId)
    return [{ link, title: material.title, revision: version.number, state: version.state, received: isReceived }]
  })
}

// 原批里尚未核发、尚未实收的材料，就是整套领取时还差的那几份。
function batchMissing(batch: Batch) {
  const received = receivedIds(batch)
  return batchRows(batch).filter(row => !row.received && row.state !== '已核发')
}

function addToBatch(materialId: string, revision: number) {
  batchItems.value = [...batchItems.value.filter(link => link.materialId !== materialId), { materialId, revision }]
}

function removeFromBatch(materialId: string) {
  batchItems.value = batchItems.value.filter(link => link.materialId !== materialId)
}

function loadRecords() {
  run(() => { records.value = listSourceRecords() }, '已读取现有工作台记录')
}

function save() {
  const record = records.value.find(r => `${r.module}:${r.row}` === source.value)
  if (current.value) {
    if (run(() => { reviseMaterial(selected.value, body.value, record); return true }, '修订已登记')) body.value = ''
  } else {
    const key = run(() => registerMaterial(title.value, kind.value, body.value, record), '材料已登记')
    if (key) { selected.value = key; title.value = ''; body.value = '' }
  }
}

function composeBatch() {
  const key = run(() => createBatch(batchTitle.value, batchDesk.value, batchItems.value.map(link => ({ ...link }))), '整批已编成')
  if (key) { batchTitle.value = ''; batchItems.value = [] }
}

function edit(key: string) {
  selected.value = key
  body.value = ''
  source.value = ''
}
</script>

<template>
  <section class="page handover-page">
    <header class="page-head">
      <div><h2>交接材料</h2><p class="page-desc">登记版本、关联审查记录并核发给接班席。</p></div>
      <RouterLink class="btn" to="/handover/desk">接班办理</RouterLink>
    </header>

    <section class="batch-panel" aria-label="整批送交" data-testid="batch-panel">
      <h3>整批送交</h3>
      <p class="page-desc">把已核发或待核发的多份材料编在同一批，送往同一个接班席。</p>
      <div class="batch-compose">
        <label>批次名称 <input v-model="batchTitle" maxlength="80" data-testid="batch-title" /></label>
        <label>发往接班席 <select v-model="batchDesk" data-testid="batch-desk"><option v-for="name in receivingDesks" :key="name">{{ name }}</option></select></label>
      </div>
      <p class="batch-label">已选材料</p>
      <ul class="batch-items">
        <li v-for="choice in batchChoices" :key="choice.link.materialId" data-testid="batch-choice">
          <span>{{ choice.title }} · 第 {{ choice.revision }} 版 · {{ choice.state }}</span>
          <button class="link" type="button" @click="removeFromBatch(choice.link.materialId)">移出批次</button>
        </li>
        <li v-if="!batchChoices.length">尚未选择材料，可在下方材料的版本中“纳入整批”</li>
      </ul>
      <button class="btn primary" type="button" data-testid="batch-create" @click="composeBatch">编成交接批次</button>

      <h3>批次记录</h3>
      <div class="batch-records">
        <article v-for="batch in ledger.batches" :key="batch.id" class="handover-card batch-card" data-testid="batch-card">
          <h4>{{ batch.title }} · 发往{{ batch.desk }} · {{ batch.state }}</h4>
          <ul class="batch-items">
            <li v-for="row in batchRows(batch)" :key="row.link.materialId">
              <span>{{ row.title }} · 第 {{ row.revision }} 版 · {{ row.state }}</span>
              <span v-if="row.received" class="pass-tag">已实收</span>
              <span v-else-if="row.state !== '已核发'" class="warn-tag">未核发</span>
            </li>
          </ul>
          <p v-if="batchMissing(batch).length" class="batch-missing" role="status" data-testid="batch-missing">
            原批还差：<span v-for="(row, index) in batchMissing(batch)" :key="row.link.materialId">{{ index ? '、' : '' }}《{{ row.title }}》第 {{ row.revision }} 版（{{ row.state }}）</span>
          </p>
          <div v-if="!batch.sentAt" class="batch-send-bar">
            <button class="btn primary" type="button" data-testid="batch-send" @click="run(() => dispatchBatch(batch.id), '整批已送交接班席')">整批送交</button>
          </div>
        </article>
        <p v-if="!ledger.batches.length">暂无交接批次</p>
      </div>
    </section>

    <label>筛选材料标题 <input v-model="keyword" type="search" data-testid="material-search" /></label>
    <div class="handover-list-scroll">
      <ul class="handover-list">
        <li v-for="item in materials" :key="item.id">
          <button class="btn" type="button" @click="edit(item.id)">{{ item.title }}</button>
          <span>{{ item.kind }} · {{ item.revisions.length }} 版</span>
          <button class="link" type="button" :data-testid="`batch-add-${item.id}`" @click="addToBatch(item.id, item.revisions[item.revisions.length - 1].number)">纳入整批</button>
        </li>
        <li v-if="!materials.length">暂无匹配的交接材料</li>
      </ul>
    </div>
    <button type="button" class="btn" @click="edit('')">新建材料</button>
    <form class="handover-form" @submit.prevent="save">
      <h3>{{ current ? `修订 ${current.title}` : '登记材料' }}</h3>
      <template v-if="!current">
        <label>材料标题 <input v-model="title" required maxlength="80" /></label>
        <label>材料类别 <select v-model="kind"><option v-for="name in materialKinds" :key="name">{{ name }}</option></select></label>
      </template>
      <label>材料正文 <textarea v-model="body" required rows="5" maxlength="60000" /></label>
      <details @toggle="($event.target as HTMLDetailsElement).open && loadRecords()">
        <summary>关联工作台原记录</summary>
        <label>来源记录 <select v-model="source"><option value="">无关联</option><option v-for="record in records" :key="`${record.module}:${record.row}`" :value="`${record.module}:${record.row}`">{{ record.title }} · {{ record.state }}</option></select></label>
      </details>
      <button type="submit" class="btn primary">{{ current ? '登记修订' : '登记材料' }}</button>
    </form>
    <section v-if="current" aria-label="材料版本">
      <h3>版本与送交</h3>
      <label>接班席 <select v-model="desk"><option v-for="name in receivingDesks" :key="name">{{ name }}</option></select></label>
      <article v-for="revision in current.revisions" :key="revision.number" class="handover-card">
        <h4>第 {{ revision.number }} 版 · {{ revision.state }}</h4>
        <p class="handover-body">{{ revision.body }}</p>
        <p v-if="revision.source">来源 {{ revision.source.title }} · {{ revision.source.state }}</p>
        <button class="btn" type="button" @click="addToBatch(current!.id, revision.number)">纳入整批</button>
        <button v-if="revision.state === '草稿'" class="btn" @click="run(() => changeRelease(current!.id, revision.number, '已核发'), '版本已核发')">核发材料</button>
        <template v-if="revision.state === '已核发'">
          <button class="btn" @click="run(() => dispatchMaterial(current!.id, revision.number, desk), '已送交接班席')">送交接班席</button>
          <button class="btn" @click="run(() => changeRelease(current!.id, revision.number, '已撤回'), '已撤回核发')">撤回核发</button>
        </template>
      </article>
    </section>
    <p v-if="notice" role="status">{{ notice }}</p>
    <p v-if="error" role="alert" class="error-text">{{ error }}</p>
  </section>
</template>
