import test from 'node:test'
import assert from 'node:assert/strict'
import { copyGame, copyView } from '../src/copy.ts'
import { createMatch, stateHash } from '../src/index.ts'

test('private drafts preserve game serialization, shared aircraft rows and detached nested values', () => {
  const source = createMatch({ scenario: 'last-chance', mode: 'full' }).snapshot()
  const [first, second] = Object.values(source.registers.air.planes)
  second.capabilities = first.capabilities
  first.bombs = -0
  first.extendedRange = undefined
  source.registers.air.maltaUses = [1, 2, 3]
  delete source.registers.air.maltaUses[1]
  source.world!.control = JSON.parse('{"__proto__":"cw","A1201":"axis"}')
  const before = structuredClone(source)
  const after = copyGame(source)
  assert.deepEqual(after, before)
  assert.equal(stateHash(after), stateHash(before))
  const planes = after.registers.air.planes
  assert.equal(planes[first.id].capabilities, planes[second.id].capabilities)
  assert.notEqual(planes[first.id].capabilities, first.capabilities)
  planes[first.id].capabilities.length = 0
  Object.values(after.units)[0].stock.fuel++
  after.registers.air.maltaUses[1] = 3
  after.world!.control.A1201 = 'cw'
  assert.deepEqual(source, before)
})

test('view copies match JSON values and detach even duplicate grants independently', () => {
  const row = { amount: -0, optional: undefined, fields: [NaN, Infinity, undefined, -Infinity] }
  delete row.fields[0]
  const view = { first: row, second: row, record: JSON.parse('{"__proto__":{"side":"cw"}}') }
  const exposed = copyView(view)
  assert.deepEqual(exposed, JSON.parse(JSON.stringify(view)))
  assert.notEqual(exposed.first, exposed.second)
  assert.notEqual(exposed.first.fields, exposed.second.fields)
  assert.notEqual(exposed.record.__proto__, view.record.__proto__)
  exposed.first.amount = 22
  assert.equal(exposed.second.amount, 0)
  assert.equal(row.amount, -0)
})
