import test from 'node:test'
import assert from 'node:assert/strict'
import { durableEraseAll, blobGet } from './durable.ts'
import { blobIdFor, textBlobIdFor, persistAttachmentBytes, restoreAttachmentBytes, dropAttachmentBytes } from './boot.ts'
import { pruneChatForPersist } from '../persistence.ts'

const savedChat = (id, att) => pruneChatForPersist({
  id: 'c-' + id,
  title: id,
  msgs: [{ id, r: 'user', t: 'read this', att }],
})

test('a PDF keeps both its bytes and its extracted text across a reload', async () => {
  await durableEraseAll()
  const att = [{
    name: 'report.pdf', modelName: 'document-1.pdf', kind: 'pdf', mime: 'application/pdf',
    source: 'pdf', pages: 3, chars: 9, data: 'PDFBYTES', text: '[extracted from PDF]\nSECRET PDF TEXT',
  }]
  await persistAttachmentBytes('pdf-1', att)
  assert.equal(await blobGet(blobIdFor('pdf-1', 0, 'report.pdf')), 'PDFBYTES')
  assert.equal(await blobGet(textBlobIdFor('pdf-1', 0, 'report.pdf')), '[extracted from PDF]\nSECRET PDF TEXT')

  const saved = savedChat('pdf-1', att)
  assert.equal(saved.msgs[0].att[0].data, undefined)
  assert.equal(saved.msgs[0].att[0].text, undefined)
  const restored = await restoreAttachmentBytes([saved])
  assert.equal(restored, 2)
  assert.equal(saved.msgs[0].att[0].data, 'PDFBYTES')
  assert.equal(saved.msgs[0].att[0].text, '[extracted from PDF]\nSECRET PDF TEXT')
  await durableEraseAll()
})

test('an OCR image keeps both its bytes and its transcription across a reload', async () => {
  await durableEraseAll()
  const att = [{ name: 'scan.png', kind: 'img', mime: 'image/png', source: 'ocr', data: 'PNGDATA', text: '[ocr] INVOICE 42' }]
  await persistAttachmentBytes('img-1', att)
  const saved = savedChat('img-1', att)
  await restoreAttachmentBytes([saved])
  assert.equal(saved.msgs[0].att[0].data, 'PNGDATA')
  assert.equal(saved.msgs[0].att[0].text, '[ocr] INVOICE 42')
  await durableEraseAll()
})

test('dropping an attachment removes both the binary and text blobs', async () => {
  await durableEraseAll()
  const att = [{ name: 'report.pdf', kind: 'pdf', source: 'pdf', data: 'PDFBYTES', text: 'TEXT' }]
  await persistAttachmentBytes('del-1', att)
  await dropAttachmentBytes([{ id: 'del-1', att }])
  assert.equal(await blobGet(blobIdFor('del-1', 0, 'report.pdf')), null)
  assert.equal(await blobGet(textBlobIdFor('del-1', 0, 'report.pdf')), null)
  await durableEraseAll()
})

test('a legacy blob with only bytes still restores its data', async () => {
  await durableEraseAll()
  await persistAttachmentBytes('old-1', [{ name: 'old.pdf', kind: 'pdf', data: 'OLD-BYTES' }])
  const saved = savedChat('old-1', [{ name: 'old.pdf', kind: 'pdf', source: 'pdf', data: 'OLD-BYTES', text: 'OLD TEXT' }])
  const restored = await restoreAttachmentBytes([saved])
  assert.equal(restored, 1)
  assert.equal(saved.msgs[0].att[0].data, 'OLD-BYTES')
  assert.equal(saved.msgs[0].att[0].text, undefined)
  await durableEraseAll()
})
