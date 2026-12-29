import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

// Keep transaction preparation and container setup outside the timed arrival burst.
export async function arrivals({ api, rpc, progress, prepare, owner, vessel, terminal, recipient }) {
  const registration = await prepare('register', { addresses: [owner, vessel] })
  const arrival = await prepare('vesselArrival', { addresses: [terminal, recipient], evidence: '0x' + 'aa'.repeat(32) })
  let serial = 0
  await rpc('evm_setAutomine', false)
  async function burst(from, tx, ids) {
    const nonce = Number(await rpc('eth_getTransactionCount', from, 'latest'))
    const requests = ids.map((id, i) => ({
      ...tx, from, nonce: '0x' + (nonce + i).toString(16), gas: '0x61a80',
      data: tx.data.slice(0, 10) + id + tx.data.slice(74),
    }))
    const start = performance.now()
    const hashes = await Promise.all(requests.map(request => rpc('eth_sendTransaction', request)))
    await rpc('evm_mine')
    const receipts = await Promise.all(hashes.map(hash => rpc('eth_getTransactionReceipt', hash)))
    assert.ok(receipts.every(r => r && Number(r.status) === 1))
    const mined = performance.now()
    const height = Number(receipts[0].blockNumber)
    await progress(height, 'routine')
    const duration = performance.now() - start
    const gas = receipts.reduce((n, r) => n + Number(r.gasUsed), 0)
    return { height, gas, executionMs: mined - start, finalityMs: duration, finalizedTPS: ids.length * 1000 / duration }
  }
  for (const size of [1, 10, 60]) {
    for (let trial = 1; trial <= 3; trial++) {
      const ids = Array.from({length: size}, () => Buffer.from(`LOAD${String(++serial).padStart(7, '0')}`).toString('hex').padEnd(64, '0'))
      await burst(owner, registration, ids)
      const evidence = createHash('sha256').update(`manifest:${size}:${trial}`).digest('hex')
      const result = await burst(vessel, { ...arrival, data: arrival.data.slice(0, -64) + evidence }, ids)
      const index = await api('/containers')
      assert.equal(index.containers.length, serial)
      const sample = await api('/containers/0x' + ids.at(-1))
      assert.equal(sample.history.at(-1).type, 'VesselArrived')
      console.log(JSON.stringify({ scenario: 'vessel-arrivals', size, trial, ...result }))
    }
  }
}
