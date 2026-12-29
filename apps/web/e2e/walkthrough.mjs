import assert from 'node:assert/strict'
import { createInterface } from 'node:readline/promises'
import { chromium, expect } from '@playwright/test'

export async function walkthrough({ base, path, rpc, progress, waitForReceipt, credits, controller, roles }) {
  const guided = process.argv.includes('--guided')
  const browser = await chromium.launch({ headless: !guided })
  const input = guided ? createInterface({ input: process.stdin, output: process.stdout }) : undefined
  input?.on('SIGINT', () => controller.abort())
  const page = await browser.newPage({ viewport: { width: 1340, height: 880 } })
  page.setDefaultTimeout(18000)
  const dialog = page.getByRole('dialog')
  const button = name => page.getByRole('button', { name, exact: true })
  let signer, expected, mode
  async function pause(text) {
    console.log(text)
    if (guided) await input.question('Enter to continue › ', { signal: controller.signal })
  }
  async function start() {
    // A wallet only inside this disposable page. Never forward arbitrary RPC methods.
    await page.exposeBinding('localWallet', async ({ frame }, { method, params }) => {
      assert.equal(frame, page.mainFrame())
      assert.equal(new URL(frame.url()).origin, base)
      if (method === 'eth_requestAccounts') return [signer]
      if (method === 'eth_chainId') return rpc(method)
      if (method === 'eth_getTransactionReceipt') return rpc(method, params[0])
      const [tx] = params
      if (method === 'eth_call' && tx.to === credits) return rpc(method, tx, 'latest')
      assert.equal(method, 'eth_sendTransaction')
      assert.equal(tx.from, signer)
      assert.equal(tx.to, expected.to)
      assert.equal(tx.value, '0x0')
      if (expected.data) assert.equal(tx.data, expected.data)
      else assert.equal(tx.to, credits)
      expected = null
      const hash = await rpc(method, { ...tx, gas: '0x2dc6c0' })
      const receipt = await waitForReceipt(hash)
      assert.equal(Number(receipt.status), 1)
      await progress(Number(receipt.blockNumber), mode)
      return hash
    })
    await page.addInitScript(() => { window.ethereum = { request: window.localWallet } })
    await page.goto(base + '/containers')
    await expect(page.getByRole('link', { name: /MSCU1234567/ })).toBeVisible()
    await pause('Two NFTs registered. MSCU1234568 has already changed custody.')
    await page.goto(base + path)
    for (const [account, action, result] of [
      [roles.owner, 'Reward 1 PLCR', /Mined/],
      [roles.vessel, 'Redeem for tracking', /0 PLCR · Tracking access/],
    ]) {
      signer = account
      expected = { to: credits }
      mode = 'routine'
      await button('Credits').click()
      if (account === roles.owner) await dialog.getByLabel('Contributor wallet').fill(roles.vessel)
      await pause(`${account === roles.owner ? 'Owner' : 'Vessel'} · ${action}`)
      await button(action).click()
      await expect(dialog.getByRole('status')).toHaveText(result, { timeout: 30000 })
      await page.keyboard.press('Escape')
    }
  }
  async function submit(from, action, extra, policy, tx) {
    signer = from
    expected = tx
    mode = policy
    const role = Object.keys(roles).find(key => roles[key] === from)
    console.log(`${role} → ${action} · ${policy}`)
    await button('Wallet actions').click()
    await dialog.getByRole('combobox').selectOption(action)
    for (const [i, address] of (extra.addresses ?? []).entries()) await dialog.locator('[name=address]').nth(i).fill(address)
    for (const key of ['caseId', 'severity', 'evidence']) {
      if (key === 'evidence' && ['authorizePortExit', 'portExit'].includes(action)) {
        await dialog.locator('input[type=file]').setInputFiles({
          name: 'release.txt', mimeType: 'text/plain', buffer: Buffer.from('signed release document'),
        })
        await expect(dialog.locator('[name=evidence]')).toHaveValue(extra.evidence)
      } else if (extra[key]) await dialog.locator(`[name=${key}]`).fill(String(extra[key]))
    }
    if (guided) await pause(`${role} · ${policy} · Review the prefilled form. The demo wallet will submit it.`)
    await dialog.locator('form button').last().click()
    await expect(dialog).toHaveCount(0, { timeout: 35000 })
    await expect(button('Wallet actions')).toBeVisible()
    assert.equal(expected, null)
    if (guided && ['vesselArrival', 'terminalReceipt', 'inspectionFailed', 'portIncident', 'portExit'].includes(action)) {
      await pause('Inspect the latest block and next step.')
    }
    if (action === 'portDispute') {
      await expect(page.getByText(/Open cases: #2/)).toBeVisible()
      await expect(page.getByText('critical', { exact: true })).toBeVisible()
      await pause('Critical dispute · Exit is blocked. Inspect the event and the case.')
    }
  }
  async function finish() {
    await expect(page.getByText('120 tariff units')).toBeVisible()
    await expect(page.getByText('80 tariff units')).toBeVisible()
    await pause('Closed · Inspect both fees and the finalized timeline.')
    await page.goto(base + '/dashboard')
    await expect(page.getByRole('link', { name: /MSCU1234568/ }).first()).toBeVisible()
    await expect(page.getByText('Demurrage · 120 units', { exact: true })).toBeVisible()
    await expect(page.getByText('Detention · 80 units', { exact: true })).toBeVisible()
    await pause('Explore the dashboard and histories. Enter ends the demo and removes its data.')
  }
  return { start, submit, finish, async close() { input?.close(); await browser.close() } }
}
